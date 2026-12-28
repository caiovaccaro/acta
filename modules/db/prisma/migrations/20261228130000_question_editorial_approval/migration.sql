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

-- Require a real boolean for every tracked draft, including inactive ones.
ALTER TABLE "questions" ADD CONSTRAINT "questions_editorial_marker_type_check"
CHECK (
  NOT COALESCE("validationResults" ? 'editorialApproved', false)
  OR jsonb_typeof("validationResults" -> 'editorialApproved') = 'boolean'
);
