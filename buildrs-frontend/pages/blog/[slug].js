import Head from 'next/head';
import Link from 'next/link';
import SiteShell from '../../components/SiteShell';
import {
  ScrollReveal,
  ParticleField,
  MouseGlow,
} from '../../components/AnimationKit';
import { BLOG_POSTS, getBlogPostBySlug } from '../../lib/blogPosts';

export default function BlogPostPage({ post, relatedPosts }) {
  if (!post) return null;

  return (
    <>
      <Head>
        <title>{`${post.title} — BuildrsHQ Blog`}</title>
        <meta name="description" content={post.desc} />
        <link rel="icon" href="/buildrs.png" />
      </Head>

      <SiteShell>
        <MouseGlow />
        <ParticleField count={12} />

        {/* Article Header */}
        <section className="relative overflow-hidden pt-32 pb-12 sm:pt-40">
          <div className="mkt-hero-bg" />
          <div className="relative mx-auto max-w-[900px] px-5 sm:px-8">
            <ScrollReveal>
              <Link
                href="/blog"
                className="mkt-mono inline-flex items-center gap-2 text-[12px] uppercase tracking-widest text-[#748194] no-underline transition-colors hover:text-[#12dce5]"
              >
                <span>←</span> Back to journal
              </Link>
            </ScrollReveal>

            <ScrollReveal delay={0.08}>
              <div className="mt-7 flex flex-wrap items-center gap-3">
                <span className="mkt-pill live">{post.tag}</span>
                <span className="mkt-mono text-[11px] uppercase tracking-widest text-[#748194]">
                  {post.date}
                </span>
                <span className="text-[#334155]">·</span>
                <span className="mkt-mono text-[11px] uppercase tracking-widest text-[#748194]">
                  {post.readTime}
                </span>
                <span className="text-[#334155]">·</span>
                <span className="mkt-mono text-[11px] uppercase tracking-widest text-[#a9b7c4]">
                  {post.author}
                </span>
              </div>
            </ScrollReveal>

            <ScrollReveal delay={0.14}>
              <h1 className="mkt-h1 mt-6 !text-[34px] !leading-[1.12] sm:!text-[48px]">
                {post.title}
              </h1>
            </ScrollReveal>

            <ScrollReveal delay={0.2}>
              <p className="mkt-sub mt-5 max-w-[680px]">{post.desc}</p>
            </ScrollReveal>

            {post.terminalLines?.length > 0 && (
              <ScrollReveal delay={0.25}>
                <div className="mkt-term mt-9">
                  <div className="mkt-term-body">
                    {post.terminalLines.map((line, idx) => (
                      <div key={idx} className={idx > 0 ? 'mt-1.5' : ''}>
                        {line.prompt && (
                          <>
                            <span className="d">{line.prompt}</span>{' '}
                            <span className={line.muted ? 'd' : ''}>{line.text}</span>
                          </>
                        )}
                        {line.arrow && (
                          <>
                            <span className="p">{line.arrow}</span> {line.text}
                          </>
                        )}
                        {line.ok && (
                          <>
                            <span className="ok">{line.ok}</span> {line.text}
                          </>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              </ScrollReveal>
            )}
          </div>
        </section>

        {/* Article Body */}
        <article className="mx-auto max-w-[900px] px-5 pb-16 sm:px-8">
          <ScrollReveal>
            <div className="mkt-card p-7 sm:p-11">
              <div className="space-y-10">
                {post.sections.map((section) => (
                  <section key={section.heading}>
                    <h2 className="mkt-h3 text-white">{section.heading}</h2>
                    <div className="mt-4 space-y-4">
                      {section.paragraphs?.map((para, idx) => (
                        <p
                          key={idx}
                          className="text-[15.5px] leading-[1.75] text-[#c3d0dc]"
                        >
                          {para}
                        </p>
                      ))}
                    </div>
                    {section.bullets?.length > 0 && (
                      <ul className="mt-5 space-y-2.5 border-l border-[#12dce5]/30 pl-5">
                        {section.bullets.map((item, idx) => (
                          <li
                            key={idx}
                            className="text-[14.5px] leading-relaxed text-[#a9b7c4]"
                          >
                            <span className="mr-2 font-mono text-[#12dce5]">▸</span>
                            {item}
                          </li>
                        ))}
                      </ul>
                    )}
                  </section>
                ))}
              </div>
            </div>
          </ScrollReveal>
        </article>

        {/* More Posts */}
        {relatedPosts.length > 0 && (
          <section className="mx-auto max-w-[900px] px-5 pb-24 sm:px-8">
            <div className="mb-6 flex items-center justify-between">
              <h2 className="mkt-eyebrow">
                <span className="dot">●</span> More from buildrs · journal
              </h2>
              <Link
                href="/blog"
                className="mkt-link-arrow text-[13px] no-underline"
              >
                All posts →
              </Link>
            </div>
            <div className="grid gap-px overflow-hidden rounded-xl border border-[#ffffff10] bg-[#ffffff10] md:grid-cols-2">
              {relatedPosts.map((item) => (
                <Link
                  key={item.slug}
                  href={`/blog/${item.slug}`}
                  className="group block bg-[#121821] p-6 no-underline transition-colors hover:bg-[#161d29]"
                >
                  <div className="flex items-center gap-3">
                    <span className="mkt-pill">{item.tag}</span>
                    <span className="mkt-mono text-[10.5px] uppercase tracking-widest text-figma-text-faint">
                      {item.date}
                    </span>
                  </div>
                  <h3 className="mkt-h3 mt-4 text-[18px] leading-snug group-hover:text-white">
                    {item.title}
                  </h3>
                  <span className="mkt-link-arrow mt-4 inline-block text-[13px]">
                    read →
                  </span>
                </Link>
              ))}
            </div>
          </section>
        )}
      </SiteShell>
    </>
  );
}

export async function getStaticPaths() {
  return {
    paths: BLOG_POSTS.map((post) => ({ params: { slug: post.slug } })),
    fallback: false,
  };
}

export async function getStaticProps({ params }) {
  const post = getBlogPostBySlug(params.slug);
  if (!post) {
    return { notFound: true };
  }
  const relatedPosts = BLOG_POSTS.filter((item) => item.slug !== post.slug).slice(0, 2);
  return {
    props: {
      post,
      relatedPosts,
    },
  };
}
