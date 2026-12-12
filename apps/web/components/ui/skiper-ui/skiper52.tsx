"use client";

// World-card adaptation of ExpandOnHover by Skiper UI (https://skiper-ui.com/v1/skiper52).
import { motion, useReducedMotion } from "framer-motion";
import type { ComponentPropsWithoutRef, ReactNode } from "react";

export function ExpandWorldCard({
  expanded,
  overlay,
  ...props
}: ComponentPropsWithoutRef<"button"> & {
  expanded: boolean;
  overlay?: ReactNode;
}) {
  const reduced = useReducedMotion();
  return (
    <motion.div
      className="world-card"
      initial={false}
      animate={{ flexGrow: expanded ? 3 : 1 }}
      transition={{ duration: reduced ? 0 : 0.3, ease: "easeInOut" }}
    >
      <button {...props} />
      {overlay}
    </motion.div>
  );
}
