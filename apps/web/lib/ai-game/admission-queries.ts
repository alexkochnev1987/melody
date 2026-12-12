export const AI_HOURLY_REQUEST_LIMIT = 100;

export const reserveLeaseSql = `INSERT INTO ai_work_leases(user_id,token,workflow_id,closing,expires_at)
  VALUES ($1,$2,$3,false,now()+interval '6 minutes')
  ON CONFLICT(user_id) DO UPDATE SET token=EXCLUDED.token,workflow_id=EXCLUDED.workflow_id,
    closing=false,expires_at=EXCLUDED.expires_at
  WHERE ai_work_leases.expires_at<=now() OR
    (ai_work_leases.workflow_id=EXCLUDED.workflow_id AND ai_work_leases.token IS NULL AND NOT ai_work_leases.closing)
  RETURNING token`;
export const reserveQuotaSql = `INSERT INTO ai_usage(user_id,window_start,requests) VALUES ($1,date_trunc('hour',now()),1)
  ON CONFLICT(user_id,window_start) DO UPDATE SET requests=ai_usage.requests+1
  WHERE ai_usage.requests<${AI_HOURLY_REQUEST_LIMIT} RETURNING requests`;
export const releaseWorkflowStepSql = `UPDATE ai_work_leases SET token=NULL,expires_at=now()+interval '6 minutes'
  WHERE user_id=$1 AND token=$2 AND workflow_id=$3`;
export const finishWorkflowSql = 'UPDATE ai_work_leases SET closing=true WHERE user_id=$1 AND workflow_id=$2';
export const deleteClosedWorkflowSql = 'DELETE FROM ai_work_leases WHERE user_id=$1 AND workflow_id=$2 AND token IS NULL AND closing';
export const releaseStandaloneSql = 'DELETE FROM ai_work_leases WHERE user_id=$1 AND token=$2 AND workflow_id IS NULL';

// Wizard drafts already persist the account reservation. Release only this request's token.
export const releaseWizardStepSql = 'DELETE FROM ai_work_leases WHERE user_id=$1 AND token=$2 AND workflow_id=$3';
