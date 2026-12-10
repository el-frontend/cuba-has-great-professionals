UPDATE evaluation_case
SET candidate_user_id = NULL
WHERE candidate_user_id IS NOT NULL AND EXISTS (
  SELECT 1 FROM evaluation_privacy_request
  WHERE case_id = evaluation_case.id AND scope = 'case' AND status = 'accepted'
);
