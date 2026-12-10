import { cn } from "@/lib/utils";

function VerifiedSealSvg({ className }: { className?: string }) {
  return (
    <svg
      viewBox="0 0 36 36"
      fill="none"
      aria-hidden="true"
      className={cn("shrink-0 drop-shadow-xs", className)}
    >
      <path
        d="M18 2.2l3.4 2.1 4-.5 1.8 3.6 3.7 1.6-.4 4 2.3 3.3-2.3 3.3.4 4-3.7 1.6-1.8 3.6-4-.5L18 33.8l-3.4-2.1-4 .5-1.8-3.6-3.7-1.6.4-4L3.2 18l2.3-3.3-.4-4 3.7-1.6 1.8-3.6 4 .5L18 2.2z"
        fill="#1E9E6A"
        stroke="#FFFFFF"
        strokeWidth="2.4"
        strokeLinejoin="round"
      />
      <path
        d="M12.5 18.2l3.7 3.7 7.6-7.8"
        stroke="#FFFFFF"
        strokeWidth="2.9"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

/**
 * Circular portrait emblem of Gatalina Ríos with #FF6B2B orange ring and #1E9E6A verified badge.
 * Respects minimum 36px legibility per Manual de Identidad Visual V1.0.
 */
export function MichiBrandAvatar({
  size = 44,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/michi-avatar.png"
      alt="Michiestudio IA Animacion"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={cn("shrink-0 object-contain select-none", className)}
    />
  );
}

/**
 * Official circular badge lockup (Gatalina Ríos + angled MICHIESTUDIO / IA ANIMACION ribbons).
 */
export function MichiBrandBadge({
  size = 112,
  className,
}: {
  size?: number;
  className?: string;
}) {
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src="/brand/michi-badge.png"
      alt="Michiestudio IA Animacion — by Checa Nota México"
      width={size}
      height={size}
      style={{ width: size, height: size }}
      className={cn(
        "shrink-0 object-contain select-none drop-shadow-[0_6px_16px_rgba(19,34,56,0.22)]",
        className,
      )}
    />
  );
}

/**
 * Horizontal editorial brand lockup replicating the official two-tier angled banner:
 * - Left: Gatalina Ríos circular emblem (#FF6B2B ring)
 * - Top bar: Azul Noche (#132238) + Naranja Editorial (#FF6B2B) diagonal left slash + "MICHIESTUDIO"
 * - Bottom bar: Crema Papel (#F7F4EE) + Verde Verificado (#1E9E6A) diagonal right slash + "IA ANIMACION · BY CHECA NOTA MÉXICO"
 */
export function MichiBrandLockup({
  variant = "hero",
  className,
}: {
  variant?: "sidebar" | "hero";
  className?: string;
}) {
  if (variant === "sidebar") {
    return (
      <div className={cn("flex items-center gap-2.5 select-none", className)}>
        <MichiBrandAvatar size={46} />
        <div className="min-w-0 flex-1">
          <div className="relative inline-flex max-w-full flex-col">
            {/* Top angled navy/orange ribbon */}
            <div className="relative flex items-center bg-[#0C1728] pl-3 pr-2.5 py-1 -skew-x-10 border border-white/10 shadow-xs">
              <span
                aria-hidden="true"
                className="absolute left-0 top-0 bottom-0 w-1.5 bg-[#FF6B2B]"
              />
              <span className="skew-x-10 font-[family-name:var(--font-heading)] text-[13px] font-extrabold italic tracking-[-0.02em] text-white leading-none">
                MICHIESTUDIO
              </span>
            </div>
            {/* Bottom angled cream/green ribbon */}
            <div className="relative -mt-px ml-1 flex items-center bg-[#F7F4EE] pl-2 pr-3.5 py-0.5 -skew-x-10 shadow-2xs">
              <span className="skew-x-10 font-[family-name:var(--font-heading)] text-[9.5px] font-extrabold tracking-[0.04em] text-[#132238] leading-tight">
                IA ANIMACION
              </span>
              <span
                aria-hidden="true"
                className="absolute right-0 top-0 bottom-0 w-1.5 bg-[#1E9E6A]"
              />
            </div>
          </div>
          <p className="mt-1 pl-0.5 text-[9.5px] font-mono uppercase tracking-[0.09em] text-[#F7F4EE]/65">
            by Checa Nota México
          </p>
        </div>
      </div>
    );
  }

  return (
    <div
      className={cn(
        "inline-flex items-center gap-3 sm:gap-4 select-none",
        className,
      )}
    >
      <MichiBrandAvatar size={76} className="sm:h-[88px] sm:w-[88px]" />
      <div className="relative flex flex-col items-start">
        <div className="relative flex items-center bg-[#132238] pl-4 pr-6 py-2 -skew-x-10 shadow-md">
          <span
            aria-hidden="true"
            className="absolute left-0 top-0 bottom-0 w-2.5 bg-[#FF6B2B]"
          />
          <span className="skew-x-10 font-[family-name:var(--font-heading)] text-xl sm:text-2xl font-extrabold italic tracking-[-0.02em] text-white leading-none">
            MICHIESTUDIO
          </span>
          <VerifiedSealSvg className="skew-x-10 absolute -right-3.5 -top-3.5 h-8 w-8" />
        </div>
        <div className="relative -mt-0.5 ml-2 flex items-center bg-[#F7F4EE] border border-[#DDD7C9] pl-3.5 pr-5 py-1 -skew-x-10 shadow-sm">
          <span className="skew-x-10 font-[family-name:var(--font-heading)] text-[11px] sm:text-xs font-extrabold tracking-[0.05em] text-[#132238] leading-none">
            IA ANIMACION · BY CHECA NOTA MÉXICO
          </span>
          <span
            aria-hidden="true"
            className="absolute right-0 top-0 bottom-0 w-2.5 bg-[#1E9E6A]"
          />
        </div>
      </div>
    </div>
  );
}

/**
 * Thin 3-color brand rule (Naranja Editorial + Azul Noche + Verde Verificado).
 */
export function MichiEditorialRule({ className }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      className={cn("flex h-1 w-full overflow-hidden", className)}
    >
      <div className="w-1/4 bg-[#FF6B2B]" />
      <div className="flex-1 bg-[#132238]" />
      <div className="w-1/6 bg-[#1E9E6A]" />
    </div>
  );
}
