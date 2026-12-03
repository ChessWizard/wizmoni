import { Mark } from './icons';

/** What a screen needs to show the installation's own name and mark. */
export interface BrandView {
  name: string;
  description: string | null;
  logoUrl: string | null;
}

/**
 * The installation's mark and name: an uploaded or linked logo when there is one, else
 * wizmoni's own mark, and the default name drawn in two weights.
 */
export function BrandLockup({ brand, tagline, compact = false }: { brand: BrandView; tagline?: string | null; compact?: boolean }) {
  const isDefault = brand.name === 'wizmoni';
  return (
    <span className="brand-lockup">
      {brand.logoUrl ? (
        <span className="brand-mark brand-logo" role="img" aria-label={brand.name} style={{ backgroundImage: `url("${brand.logoUrl.replace(/"/g, '%22')}")` }} />
      ) : (
        <Mark className="brand-mark" />
      )}
      {compact ? (
        <span className="brand-name">{isDefault ? <>wiz<span>moni</span></> : brand.name}</span>
      ) : (
        <span className="brand-text">
          <span className="brand-name">{isDefault ? <>wiz<span>moni</span></> : brand.name}</span>
          {tagline ?? brand.description ? <span className="faint xs brand-tagline">{tagline ?? brand.description}</span> : null}
        </span>
      )}
    </span>
  );
}
