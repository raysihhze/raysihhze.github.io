import { useIsMounted } from '@hooks/useIsMounted';
import { useTranslation } from '@hooks/useTranslation';
import { translateCategoryName } from '@lib/content/category-translate';
import { encodeSlug } from '@lib/url';
import { cn, shuffleArray } from '@lib/utils';
import { useMemo } from 'react';
import { localizedPath } from '@/i18n';
import type { PostRefWithCategory } from '@/types/blog';

interface Props {
  allPosts: PostRefWithCategory[];
  relatedPosts: PostRefWithCategory[];
  leftCount: number;
  rightCount: number;
  locale?: string;
}

/**
 * Wrapper component to coordinate random post selection for small post counts
 * Ensures no duplicate posts between left (random) and right (related/fallback) sides
 */
export default function PostFooterLists({ allPosts, relatedPosts, leftCount, rightCount, locale }: Props) {
  const { t } = useTranslation(locale);
  const isMounted = useIsMounted();
  const { leftPosts, rightPosts, hasRelatedPosts } = useMemo(() => {
    const hasRelated = relatedPosts.length > 0;

    // Debug logging
    if (import.meta.env.DEV) {
      console.log('[PostFooterLists] relatedPosts:', relatedPosts);
      console.log('[PostFooterLists] hasRelated:', hasRelated);
    }

    // Shuffle once and split to avoid duplicates
    const shuffled = isMounted ? shuffleArray(allPosts) : [];
    return {
      leftPosts: shuffled.slice(0, leftCount),
      rightPosts: hasRelated ? relatedPosts : shuffled.slice(leftCount, leftCount + rightCount),
      hasRelatedPosts: hasRelated,
    };
  }, [allPosts, relatedPosts, leftCount, rightCount, isMounted]);

  const rightTitle = hasRelatedPosts ? t('post.relatedPosts') : '';

  return (
    <>
      {/* Left side: Random posts */}
      <div className="flex flex-col gap-3">
        <h2 className="font-semibold text-base text-foreground/85 tracking-tight">{t('post.randomPosts')}</h2>
        <div className="flex flex-col gap-2">
          {leftPosts.map((post, index) => (
            <a
              key={post.slug}
              href={localizedPath(`/post/${encodeSlug(post.link ?? post.slug)}`, locale)}
              className="motion-reveal group flex gap-3 rounded-lg border border-border/60 bg-card/70 p-3 text-sm transition-all duration-200 [--rise-y:0.75rem] hover:border-primary/40 hover:bg-card"
            >
              <span className="shrink-0 pt-0.5 font-mono text-muted-foreground/60 text-xs">0{index + 1}</span>
              <div className="flex min-w-0 flex-col gap-0.5">
                {post.categoryName && (
                  <div className="truncate text-muted-foreground text-xs">
                    {locale ? translateCategoryName(post.categoryName, locale) : post.categoryName}
                  </div>
                )}
                <div className="line-clamp-2 font-medium text-foreground/90 transition-colors group-hover:text-primary">
                  {post.title}
                </div>
              </div>
            </a>
          ))}
        </div>
      </div>

      {/* Right side: Related or fallback posts */}
      {rightPosts.length > 0 && (
        <div className="flex flex-col gap-3">
          <h2 className="font-semibold text-base text-foreground/85 tracking-tight">{rightTitle}</h2>
          <div className={cn('flex flex-col gap-2', { '-mt-3 pt-9 md:-mt-4 md:pt-0': !hasRelatedPosts })}>
            {rightPosts.map((post, index) => (
              <a
                key={post.slug}
                href={localizedPath(`/post/${encodeSlug(post.link ?? post.slug)}`, locale)}
                className="motion-reveal group flex gap-3 rounded-lg border border-border/60 bg-card/70 p-3 text-sm transition-all duration-200 [--rise-y:0.75rem] hover:border-primary/40 hover:bg-card"
              >
                <span className="shrink-0 pt-0.5 font-mono text-muted-foreground/60 text-xs">
                  0{index + (hasRelatedPosts ? 1 : leftCount + 1)}
                </span>
                <div className="flex min-w-0 flex-col gap-0.5">
                  {post.categoryName && (
                    <div className="truncate text-muted-foreground text-xs">
                      {locale ? translateCategoryName(post.categoryName, locale) : post.categoryName}
                    </div>
                  )}
                  <div className="line-clamp-2 font-medium text-foreground/90 transition-colors group-hover:text-primary">
                    {post.title}
                  </div>
                </div>
              </a>
            ))}
          </div>
        </div>
      )}
    </>
  );
}
