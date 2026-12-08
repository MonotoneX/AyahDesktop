import * as React from "react";
import { cn } from "@/lib/utils";

export interface SliderProps
  extends Omit<React.InputHTMLAttributes<HTMLInputElement>, "type"> {}

export function Slider({ className, ...props }: SliderProps) {
  return (
    <input
      type="range"
      className={cn(
        "h-2 cursor-pointer touch-none accent-(--accent) rounded-lg bg-(--border)",
        className
      )}
      {...props}
    />
  );
}
