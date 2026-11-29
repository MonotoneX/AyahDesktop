import * as React from "react";
import { cn } from "@/lib/utils";

export interface SliderProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {}

export function Slider({ className, ...props }: SliderProps) {
  return (
    <input
      type="range"
      className={cn(
        "h-1.5 cursor-pointer accent-[var(--accent)] rounded-lg bg-[var(--border)]",
        className
      )}
      {...props}
    />
  );
}
