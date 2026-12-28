import { NextResponse } from 'next/server';
export const dynamic = 'force-dynamic';
import { prisma } from '@/lib/prisma';

export async function GET(request: Request) {
  try {
    const verdicts = await prisma.verdict.findMany({
      where: {
        question: {
          is: {},
        },
      },
      orderBy: [{ updatedAt: new URL(request.url).searchParams.get('sort') === 'asc' ? 'asc' : 'desc' }, { id: 'asc' }],
      include: {
        question: {
          include: {
            topic: true,
            articleStances: {
              include: {
                article: {
                  include: {
                    outlet: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    // Calculate article and outlet counts for each verdict
    const verdictsWithCounts = verdicts
      .filter((verdict) => verdict.question)
      .map((verdict) => {
        const articleIds = new Set(
          verdict.question.articleStances.map((as) => as.article.id)
        );
        const outletIds = new Set(
          verdict.question.articleStances.map((as) => as.article.outlet.id)
        );

        return {
          ...verdict,
          _count: {
            articles: articleIds.size,
            outlets: outletIds.size,
          },
        };
      });

    return NextResponse.json(verdictsWithCounts);
  } catch (error) {
    console.error('Error fetching verdicts:', error);
    return NextResponse.json(
      { error: 'Failed to fetch verdicts' },
      { status: 500 }
    );
  }
}

