import * as React from "react";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
  "inline-flex items-center justify-center gap-1.5 whitespace-nowrap rounded-lg text-[0.88rem] font-semibold transition-[background-color,border-color,color,transform] duration-100 cursor-pointer select-none touch-manipulation active:scale-[0.97] disabled:pointer-events-none disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-(--accent)",
  {
    variants: {
      variant: {
        default:
          "bg-(--surface) text-(--text) border border-(--border) hover:bg-(--surface-alt)",
        accent:
          "bg-(--accent) text-(--accent-text) border border-(--accent) hover:bg-(--accent-hover)",
        secondary:
          "bg-(--surface-alt) text-(--text) border border-transparent hover:border-(--border)",
        ghost:
          "bg-transparent text-(--text-muted) hover:bg-(--surface-alt) hover:text-(--text)",
      },
      size: {
        default: "h-9 px-3 py-1.5",
        sm: "h-8 px-2.5 text-[0.82rem]",
        icon: "h-9 w-9 p-0",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  }
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {}

export const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, type = "button", ...props }, ref) => {
    return (
      <button
        ref={ref}
        type={type}
        className={cn(buttonVariants({ variant, size, className }))}
        {...props}
      />
    );
  }
);
Button.displayName = "Button";
