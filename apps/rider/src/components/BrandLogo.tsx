import React from "react";

interface BrandLogoProps {
  size?: "sm" | "md" | "lg" | "xl";
  variant?: "full" | "mark";
}

const SIZE_MAP = {
  sm: { icon: "w-7 h-7", title: "text-base" },
  md: { icon: "w-9 h-9", title: "text-xl" },
  lg: { icon: "w-12 h-12", title: "text-2xl" },
  xl: { icon: "w-16 h-16", title: "text-3xl" },
} as const;

export const BrandLogo: React.FC<BrandLogoProps> = ({ size = "md", variant = "full" }) => {
  const s = SIZE_MAP[size];

  return (
    <div className="inline-flex items-center gap-2.5 select-none">
      <img
        src="/brand/logo.png"
        alt="Amicure Pharma"
        className={`${s.icon} object-contain brand-logo-img`}
      />
      {variant === "full" && (
        <div className="flex flex-col leading-none">
          <span className={`font-heading font-bold text-foreground ${s.title}`}>Amicure</span>
          <span className="text-[10px] font-medium text-muted-foreground tracking-widest uppercase">
            PHARMA
          </span>
        </div>
      )}
    </div>
  );
};
