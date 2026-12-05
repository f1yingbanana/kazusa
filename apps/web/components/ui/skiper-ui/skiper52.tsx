"use client";

// World-card adaptation of ExpandOnHover by Skiper UI (https://skiper-ui.com/v1/skiper52).
import { motion, useReducedMotion, type HTMLMotionProps } from "framer-motion";

export function ExpandWorldCard({
  expanded,
  ...props
}: HTMLMotionProps<"button"> & { expanded: boolean }) {
  const reduced = useReducedMotion();
  return (
    <motion.button
      {...props}
      initial={false}
      animate={{ flexGrow: expanded ? 3 : 1 }}
      transition={{ duration: reduced ? 0 : 0.3, ease: "easeInOut" }}
    />
  );
}
