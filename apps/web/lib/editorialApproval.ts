interface DraftVersion {
  topicId: string;
  validationStatus: string;
  updatedAt: Date;
  validationResults: unknown;
  topic: { moderationStatus: string };
}

interface DraftEdit {
  topicId?: unknown;
  expectedUpdatedAt?: unknown;
  approveEditorialQuestion?: unknown;
  validationStatus?: unknown;
  isActive?: unknown;
}

export function hasEditorialApprovalRecord(review: unknown): boolean {
  return review !== null && typeof review === 'object' && !Array.isArray(review) && 'editorialApproved' in review;
}

export function editorialTopicIsLocked(current: { validationStatus: string; validationResults: unknown }): boolean {
  return current.validationStatus === 'validated' && hasEditorialApprovalRecord(current.validationResults);
}

export function editorialUpdateError(body: unknown): string | null {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return 'Expected a question update object.';
  if ('validationResults' in body || 'editorialApproved' in body) return 'Approval records are managed by the server.';
  if ('approveEditorialQuestion' in body && typeof body.approveEditorialQuestion !== 'boolean') {
    return 'Approval confirmation must be a boolean.';
  }
  if ('approveEditorialQuestion' in body && body.approveEditorialQuestion === true
    && (!('isActive' in body) || body.isActive !== true
      || !('validationStatus' in body) || body.validationStatus !== 'validated')) {
    return 'Approval must activate a validated question.';
  }
  if ('isActive' in body && typeof body.isActive !== 'boolean') return 'Active status must be a boolean.';
  if ('isActive' in body && body.isActive === true && 'validationStatus' in body && body.validationStatus !== 'validated') {
    return 'An active question must be validated.';
  }
  return null;
}

export function editorialDraftConflict(current: DraftVersion, edit: DraftEdit): string | null {
  if (edit.expectedUpdatedAt !== current.updatedAt.toISOString()) {
    return 'Question changed. Reload and review the latest draft before saving.';
  }
  if (editorialTopicIsLocked(current) && edit.topicId && edit.topicId !== current.topicId) {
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
