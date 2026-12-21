"use strict";
const fs = require("fs/promises");
const { completeWipItem, setAutomationStatus, setAutomationStage } = require("./firebaseAdmin");
const { processISTBatch, verifyBatchPackages } = require("./batchSignature");
const { login } = require("./msptApi");
const { removeSuccessfulJob } = require("./queueHousekeeping");

async function save(job) {
  const { filepath, ...payload } = job;
  await fs.writeFile(filepath, JSON.stringify(payload, null, 2));
}

async function markAll(job, status, message) {
  await Promise.all((job.packageIds || []).map(async id => {
    try {
      await setAutomationStatus(id, job.id, status, message);
    } catch (error) {
      console.error(`BATCH ${job.id}: could not update ${id}: ${error.message}`);
    }
  }));
}

async function applyVerification(job, result) {
  const successIds = new Set((result?.verified || []).map(entry => entry.id));
  const verified = [], review = [];
  for (const id of job.packageIds) {
    if (successIds.has(id)) {
      try {
        const moved = await completeWipItem(id, "signed_out", job.id);
        if (moved.completed || moved.alreadyCompleted) {
          verified.push(id);
          console.log(`BATCH: ${id} verified and moved to Completed.`);
          continue;
        }
        throw new Error("Firestore record missing or claim changed.");
      } catch (error) {
        console.error(`BATCH ${id}: verified by MSPT but Firestore update failed: ${error.message}`);
        await setAutomationStatus(id, job.id, "review", `MSPT verified Save, but Firestore completion failed: ${error.message}`);
        review.push(id);
        continue;
      }
    }
    const message = result?.diagnostics?.[id] || "MSPT did not verify Signed By and signature date after the batch Save. Check MSPT before retrying.";
    await setAutomationStatus(id, job.id, "review", message);
    review.push(id);
  }
  job.verifiedIds = verified;
  job.reviewIds = review;
  job.status = review.length ? "review" : "completed";
  job.completedAt = new Date().toISOString();
  await save(job);
  if (job.status === "completed") await removeSuccessfulJob(job);
  console.log(`BATCH ${job.id}: ${verified.length} completed; ${review.length} need review.`);
}

async function processBatchJob(job) {
  job.status = "processing";
  job.startedAt = new Date().toISOString();
  await save(job);

  // Canceling a queued batch invalidates ALL member claims. If the worker
  // can't claim every ID, it must NOT submit the batch.
  const claimed = [];
  for (const id of job.packageIds) {
    try {
      if (await setAutomationStatus(id, job.id, "processing")) claimed.push(id);
      else break;
    } catch (error) {
      console.error(`BATCH: claim failed for ${id}: ${error.message}`);
      break;
    }
  }
  if (claimed.length !== job.packageIds.length) {
    job.status = "skipped";
    job.error = "Batch claim was canceled or changed before processing. No Save attempted.";
    await markAll(job, "failed", job.error);
    await save(job);
    return;
  }

  try {
    const result = await processISTBatch(job, {
      onStage: async stage => {
        await Promise.all(job.packageIds.map(id => setAutomationStage(id, job.id, stage)));
      },
      onBeforeSave: async () => {
        // Durable write BEFORE clicking MSPT Save. After this point, failures
        // cannot be retried automatically without verifying MSPT.
        job.saveAttempted = true;
        job.saveAttemptedAt = new Date().toISOString();
        await save(job);
        await Promise.all(job.packageIds.map(id => setAutomationStage(id, job.id, "Save requested — verifying result")));
      },
    });
    job.result = result;
    await applyVerification(job, result);
  } catch (error) {
    job.error = error?.message || "Unknown batch worker error";
    console.error(`BATCH ${job.id}: ${job.error}`);
    if (!job.saveAttempted) {
      job.status = "failed";
      job.completedAt = new Date().toISOString();
      await markAll(job, "failed", job.error);
      await save(job);
      return;
    }

    // Attempt read-only verification even after browser/network failure.
    // If login/API still fails, all unverified members require manual review.
    let result = { verified: [], unverified: job.packageIds, diagnostics: {} };
    try {
      const session = await login();
      result = await verifyBatchPackages(session.token, job.packageIds, job.signatureField, 5);
    } catch (verificationError) {
      console.error(`BATCH: recovery verification unavailable: ${verificationError.message}`);
    }
    result.diagnostics = { ...result.diagnostics };
    for (const id of result.unverified) {
      result.diagnostics[id] = `Save may have been attempted: ${job.error}. Verify ${id} in MSPT before retrying.`;
    }
    job.result = result;
    await applyVerification(job, result);
  }
}

module.exports = { processBatchJob };
