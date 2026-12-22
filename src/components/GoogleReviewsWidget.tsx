import { useState } from 'react';
import { ChevronLeft, ChevronRight, ExternalLink, MapPin, Star } from 'lucide-react';
import type { StudioReview } from '../types.ts';

interface GoogleReviewsWidgetProps {
  reviews: StudioReview[];
}

export function GoogleReviewsWidget({ reviews }: GoogleReviewsWidgetProps) {
  const [page, setPage] = useState(0);
  const perPage = 3;
  const totalPages = Math.max(1, Math.ceil(reviews.length / perPage));
  const visible = reviews.slice(page * perPage, page * perPage + perPage);

  return (
    <section
      aria-label="Google Maps Studio Reviews"
      className="border-y border-[#E8B954]/25 bg-[#0B0E15]/95 py-10"
    >
      <div className="mx-auto max-w-[1200px] px-6">
        {/* Google Reviews Header Bar matching concert banner gold & dark brick palette */}
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-6 border-b border-[#E8B954]/20 mb-6">
          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-center gap-2.5">
              <svg width="24" height="24" viewBox="0 0 48 48" aria-hidden="true">
                <path
                  fill="#EA4335"
                  d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z"
                />
                <path
                  fill="#4285F4"
                  d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z"
                />
                <path
                  fill="#FBBC05"
                  d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z"
                />
                <path
                  fill="#34A853"
                  d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z"
                />
              </svg>
              <div>
                <p className="font-display text-lg font-bold text-ivory-gold-gradient leading-tight">
                  Google Reviews · Vocal Mastery Voice Studio West Philly
                </p>
                <p className="text-xs text-[#F5E7C8] flex items-center gap-1.5 mt-0.5">
                  <MapPin className="w-3.5 h-3.5 text-[#E8B954]" />
                  600 Block S. Conestoga St., Philadelphia, PA 19143
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 border-l border-white/15 pl-4">
              <span className="font-mono text-2xl font-bold text-white tabular-nums">5.0</span>
              <div className="flex items-center gap-0.5 text-[#FCBF02]" aria-label="5.0 out of 5 stars on Google">
                {Array.from({ length: 5 }).map((_, i) => (
                  <Star key={i} className="w-4 h-4 fill-current" />
                ))}
              </div>
              <span className="text-xs text-[#DCD3C2]">{reviews.length} Verified 5★ Reviews</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {totalPages > 1 && (
              <div className="flex items-center gap-1 mr-1">
                <button
                  type="button"
                  onClick={() => setPage((p) => (p - 1 + totalPages) % totalPages)}
                  className="border border-white/20 p-1.5 text-white hover:border-[#E8B954] hover:text-[#E8B954] cursor-pointer"
                  aria-label="Previous Google reviews"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setPage((p) => (p + 1) % totalPages)}
                  className="border border-white/20 p-1.5 text-white hover:border-[#E8B954] hover:text-[#E8B954] cursor-pointer"
                  aria-label="Next Google reviews"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
            <a
              href="https://www.google.com/maps/place/?q=place_id:ChIJlb9JqcnHxokRIaVcpmkbHek"
              target="_blank"
              rel="noopener noreferrer"
              className="btn-stage-gold inline-flex items-center gap-1.5 px-4 py-2 text-xs font-display font-bold tracking-wide transition-all whitespace-nowrap"
            >
              Read All on Google Maps
              <ExternalLink className="w-3.5 h-3.5" />
            </a>
          </div>
        </div>

        {/* Real Verified Google Review Cards */}
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {visible.map((rev) => (
            <article
              key={rev.id}
              className="border border-[#E8B954]/22 bg-[#111622] p-5 flex flex-col justify-between"
            >
              <div>
                <div className="flex items-center justify-between mb-3">
                  <div className="flex items-center gap-0.5 text-[#FCBF02]">
                    {Array.from({ length: rev.rating }).map((_, i) => (
                      <Star key={i} className="w-3.5 h-3.5 fill-current" />
                    ))}
                  </div>
                  <span className="text-[11px] font-mono text-[#E8B954]">{rev.dateLabel || 'Google Review'}</span>
                </div>
                <p className="text-sm leading-relaxed text-white/90 line-clamp-6">“{rev.quote}”</p>
              </div>
              <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                <div>
                  <p className="text-sm font-bold text-[#F5E7C8]">{rev.author}</p>
                  <p className="text-xs text-[#B3A996]">{rev.role}</p>
                </div>
                {rev.googleUrl && (
                  <a
                    href={rev.googleUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] font-semibold text-[#E8B954] hover:underline shrink-0"
                  >
                    Google ↗
                  </a>
                )}
              </div>
            </article>
          ))}
        </div>
      </div>
    </section>
  );
}
