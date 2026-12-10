import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const badgeVariants = cva(
  "inline-flex items-center rounded-md border px-2 py-0.5 text-xs font-semibold transition-colors",
  {
    variants: {
      variant: {
        default:
          "border-[#132238]/15 bg-[#132238]/10 text-[#132238]",
        secondary:
          "border-border bg-secondary text-secondary-foreground",
        outline:
          "border-border bg-white/70 text-[#2D3748]",
        success:
          "border-[#1E9E6A]/35 bg-[#1E9E6A]/12 text-[#126B47]",
        warning:
          "border-[#FF6B2B]/35 bg-[#FF6B2B]/12 text-[#9A3412]",
        destructive:
          "border-red-600/30 bg-red-600/10 text-red-700",
      },
    },
    defaultVariants: {
      variant: "default",
    },
  },
);

export interface BadgeProps
  extends React.HTMLAttributes<HTMLDivElement>,
    VariantProps<typeof badgeVariants> {}

function Badge({ className, variant, ...props }: BadgeProps) {
  return (
    <div className={cn(badgeVariants({ variant }), className)} {...props} />
  );
}

export { Badge, badgeVariants };
