interface DraftVersion {
  topicId: string;
  validationStatus: string;
  updatedAt: Date;
  topic: { moderationStatus: string };
}

interface DraftEdit {
  topicId?: unknown;
  expectedUpdatedAt?: unknown;
  approveEditorialQuestion?: unknown;
  validationStatus?: unknown;
  isActive?: unknown;
}

export function editorialDraftConflict(current: DraftVersion, edit: DraftEdit): string | null {
  if (edit.expectedUpdatedAt !== current.updatedAt.toISOString()) {
    return 'Question changed. Reload and review the latest draft before saving.';
  }
  if (current.validationStatus === 'validated' && edit.topicId && edit.topicId !== current.topicId) {
    return 'A validated draft cannot change topics. Create a new draft under the intended topic.';
  }
  if (edit.isActive === true && (
    edit.approveEditorialQuestion !== true ||
    current.validationStatus !== 'validated' ||
    edit.validationStatus !== 'validated' ||
    current.topic.moderationStatus !== 'approved'
  )) return 'Explicit approval of a validated draft is required';
  return null;
}
