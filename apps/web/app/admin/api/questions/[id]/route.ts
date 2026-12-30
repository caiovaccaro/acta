import { editorialDraftConflict, editorialUpdateError } from '@/lib/editorialApproval';
import { cookies } from 'next/headers';
import { ADMIN_SESSION_COOKIE, verifySessionTokenEdge } from '@/lib/adminAuthEdge';
import { NextResponse } from 'next/server';
export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/prisma';

export async function GET(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const session = await verifySessionTokenEdge(cookies().get(ADMIN_SESSION_COOKIE)?.value);
    if (!session) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    const question = await prisma.question.findUnique({
      where: { id: params.id },
      include: {
        topic: true,
        _count: {
          select: {
            articleStances: true,
            verdicts: true,
          },
        },
      },
    });

    if (!question) {
      return NextResponse.json(
        { error: 'Question not found' },
        { status: 404 }
      );
    }

    return NextResponse.json(question);
  } catch (error) {
    console.error('Error fetching question:', error);
    return NextResponse.json(
      { error: 'Failed to fetch question' },
      { status: 500 }
    );
  }
}

export async function PUT(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const session = await verifySessionTokenEdge(cookies().get(ADMIN_SESSION_COOKIE)?.value);
    if (!session) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    const body = await request.json().catch(() => null);
    const invalid = editorialUpdateError(body);
    if (invalid) return NextResponse.json({ error: invalid }, { status: 400 });
    const {
      questionText,
      contextBlurb,
      validationStatus,
      isActive,
      suggestions,
      isFeatured,
      featuredOrder,
      topicId,
    } = body;

    return await prisma.$transaction(async (tx) => {
      const current = await tx.question.findUniqueOrThrow({ where: { id: params.id }, select: { validationResults: true, validationStatus: true, updatedAt: true, topicId: true, isActive: true, source: true, topic: { select: { moderationStatus: true } } } });
      const review = current.validationResults;
      const editorialApproval = review && typeof review === 'object' && !Array.isArray(review)
        && 'editorialApproved' in review;
      if (body.expectedUpdatedAt !== current.updatedAt.toISOString()) {
        return NextResponse.json({ error: 'Question changed. Reload and review the latest version before saving.' }, { status: 409 });
      }
      // Validate explicit confirmation and the exact version the editor saw
      // before the same transaction changes approval and activation.
      if (!editorialApproval && (body.approveEditorialQuestion === true ||
        (isActive === true && !current.isActive && current.source === 'auto_discovered'))) {
        return NextResponse.json({ error: 'This question has no editorial draft to approve.' }, { status: 409 });
      }
      if (isActive === true && validationStatus !== 'validated') {
        return NextResponse.json({ error: 'An active question must be validated.' }, { status: 409 });
      }
      if (body.approveEditorialQuestion === true
        && (!editorialApproval || isActive !== true || validationStatus !== 'validated')) {
        return NextResponse.json({ error: 'Approval requires a validated editorial draft and activation.' }, { status: 409 });
      }
      if (editorialApproval) {
        const conflict = editorialDraftConflict(current, body);
        if (conflict) return NextResponse.json({ error: conflict }, { status: 409 });
      }

      const question = await tx.question.update({
        where: {
          id: params.id,
          updatedAt: new Date(body.expectedUpdatedAt),
          topicId: current.topicId,
          validationStatus: current.validationStatus,
          isActive: current.isActive,
          source: current.source,
          validationResults: current.validationResults as never,
        },
        data: {
          questionText,
          contextBlurb: contextBlurb || null,
          validationStatus: validationStatus || 'pending',
          isActive: isActive ?? false,
          ...(editorialApproval ? {
            validationResults: { ...review, editorialApproved: body.approveEditorialQuestion === true && isActive === true && validationStatus === 'validated' },
          } : {}),
          suggestions: suggestions || [],
          isFeatured: isFeatured ?? undefined,
          featuredOrder: featuredOrder ?? undefined,
          topicId: topicId || undefined,
        },
      });

      return NextResponse.json(question);
    }, { isolationLevel: 'Serializable' });
  } catch (error) {
    if (error && typeof error === 'object' && 'code' in error && (error.code === 'P2025' || error.code === 'P2034')) {
      return NextResponse.json({ error: 'Question changed. Refresh before saving.' }, { status: 409 });
    }
    console.error('Admin question update failed');
    return NextResponse.json(
      { error: 'Failed to update question' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  request: Request,
  { params }: { params: { id: string } }
) {
  try {
    const session = await verifySessionTokenEdge(cookies().get(ADMIN_SESSION_COOKIE)?.value);
    if (!session) return NextResponse.json({ error: 'UNAUTHORIZED' }, { status: 401 });
    await prisma.question.delete({
      where: { id: params.id },
    });

    return NextResponse.json({ success: true });
  } catch (error) {
    console.error('Admin question deletion failed');
    return NextResponse.json(
      { error: 'Failed to delete question' },
      { status: 500 }
    );
  }
}

