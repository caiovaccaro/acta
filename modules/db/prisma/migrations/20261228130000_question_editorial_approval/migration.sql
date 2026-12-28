-- Older questions have no editorial marker. Drafts created by the weekly
-- worker carry it from creation and must have explicit approval to activate.
ALTER TABLE "questions" ADD CONSTRAINT "questions_editorial_activation_check"
CHECK (
  NOT "isActive"
  OR NOT COALESCE("validationResults" ? 'editorialApproved', false)
  OR (
    "validationResults" -> 'editorialApproved' = 'true'::jsonb
    AND "validationStatus" = 'validated'
  )
);
