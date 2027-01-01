import type { PageTechnology, ServerTechnology, SessionServer } from '@/core/sdk/integrate';
import type { Tech } from '@/shared/ui/tech-logos';
import { TechLogo } from '@/shared/ui/tech-logos';

export type SdkTechnology = PageTechnology | ServerTechnology | SessionServer;

const LOGOS: Partial<Record<SdkTechnology, Tech>> = { react: 'react', next: 'nextjs', nuxt: 'nuxt', svelte: 'svelte', sveltekit: 'svelte', astro: 'astro' };

/** Letters on the color of the brand, for the ones whose mark is not among the logos. */
const LETTERS: Partial<Record<SdkTechnology, [text: string, paper: string, ink: string]>> = {
  html: ['</>', '#E34F26', '#fff'],
  javascript: ['JS', '#F7DF1E', '#111'],
  typescript: ['TS', '#3178C6', '#fff'],
  angular: ['A', '#C3002F', '#fff'],
  wordpress: ['W', '#21759B', '#fff'],
  gtm: ['GTM', '#246FDB', '#fff'],
  node: ['Node', '#3C873A', '#fff'],
  curl: ['$_', '#1F2937', '#fff'],
  python: ['Py', '#3776AB', '#FFD43B'],
  php: ['php', '#777BB4', '#fff'],
  go: ['Go', '#00758D', '#fff'],
  csharp: ['C#', '#68217A', '#fff'],
  java: ['Java', '#B45309', '#fff'],
  ruby: ['Rb', '#B01E2A', '#fff'],
  express: ['ex', '#1F2937', '#fff'],
  hono: ['Hono', '#C2410C', '#fff'],
  fastapi: ['API', '#00796B', '#fff'],
  laravel: ['L', '#D92317', '#fff'],
  aspnet: ['.NET', '#512BD4', '#fff'],
  spring: ['Sp', '#4B7F27', '#fff'],
  rails: ['Rails', '#B00000', '#fff'],
};

export function TechMark({ technology, size = 22 }: { technology: SdkTechnology; size?: number }) {
  const logo = LOGOS[technology];
  if (logo) return <TechLogo tech={logo} size={size} aria-hidden />;
  if (technology === 'vue')
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className="tech-logo">
        <path fill="#42B883" d="M1 3h5l6 10.4L18 3h5L12 22z" />
        <path fill="#35495E" d="M6 3h3.7L12 7l2.3-4H18l-6 10.4z" />
      </svg>
    );
  if (technology === 'mobile')
    return (
      <svg viewBox="0 0 24 24" width={size} height={size} aria-hidden className="tech-logo" fill="none" stroke="currentColor" strokeWidth="1.8">
        <rect x="6" y="2" width="12" height="20" rx="2.6" />
        <path d="M10.5 18.8h3" strokeLinecap="round" />
      </svg>
    );
  const [text, paper, ink] = LETTERS[technology] ?? [technology.slice(0, 2), '#475569', '#fff'];
  return (
    <span className="sdk-letters" aria-hidden style={{ width: size, height: size, background: paper, color: ink, fontSize: size * (text.length > 3 ? 0.3 : text.length > 2 ? 0.38 : 0.5) }}>
      {text}
    </span>
  );
}
