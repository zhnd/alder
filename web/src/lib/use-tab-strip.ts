"use client";

import { type KeyboardEvent, useCallback, useEffect, useState } from "react";

/**
 * Shared behavior for horizontally scrollable tab strips (project tabs,
 * worktree tabs, editor tabs):
 * - soft edge fade classes when content overflows left / right;
 * - smoothly keeps the active tab in view when changed externally;
 * - roving tabindex keyboard navigation (ArrowLeft / ArrowRight / Home / End).
 */
export function useTabStrip(activeKey: string | null | undefined) {
  const [el, setEl] = useState<HTMLDivElement | null>(null);
  const [edges, setEdges] = useState({ left: false, right: false });

  useEffect(() => {
    if (!el) return;
    const measure = () => {
      const left = el.scrollLeft > 2;
      const right = el.scrollLeft + el.clientWidth < el.scrollWidth - 2;
      setEdges((prev) => (prev.left === left && prev.right === right ? prev : { left, right }));
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    const mo = new MutationObserver(measure);
    mo.observe(el, { childList: true });
    el.addEventListener("scroll", measure, { passive: true });
    // Convert vertical mouse wheel to horizontal panning when overflowing
    const onWheel = (e: WheelEvent) => {
      if (el.scrollWidth <= el.clientWidth + 2) return;
      if (Math.abs(e.deltaY) <= Math.abs(e.deltaX)) return;
      e.preventDefault();
      el.scrollLeft += e.deltaY;
    };
    el.addEventListener("wheel", onWheel, { passive: false });
    return () => {
      ro.disconnect();
      mo.disconnect();
      el.removeEventListener("scroll", measure);
      el.removeEventListener("wheel", onWheel);
    };
  }, [el]);

  useEffect(() => {
    if (!el || !activeKey) return;
    const active = el.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]');
    active?.scrollIntoView({ behavior: "smooth", block: "nearest", inline: "nearest" });
  }, [el, activeKey]);

  const onKeyDown = useCallback((e: KeyboardEvent<HTMLElement>) => {
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight" && e.key !== "Home" && e.key !== "End") return;
    const list = e.currentTarget;
    const tabs = Array.from(list.querySelectorAll<HTMLElement>('[role="tab"]'));
    if (tabs.length < 2) return;
    const current = tabs.findIndex((t) => t === document.activeElement || t.contains(document.activeElement));
    const base = current >= 0 ? current : tabs.findIndex((t) => t.getAttribute("aria-selected") === "true");
    if (base < 0) return;
    e.preventDefault();
    const next =
      e.key === "Home"
        ? 0
        : e.key === "End"
          ? tabs.length - 1
          : (base + (e.key === "ArrowRight" ? 1 : -1) + tabs.length) % tabs.length;
    tabs[next].focus();
    tabs[next].click();
  }, []);

  const fadeClass =
    edges.left && edges.right ? "tab-fade-both" : edges.left ? "tab-fade-left" : edges.right ? "tab-fade-right" : "";

  return { ref: setEl, fadeClass, onKeyDown };
}
