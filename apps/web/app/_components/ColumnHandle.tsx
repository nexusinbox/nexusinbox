"use client";

// The grip between two columns: drag it, use the arrow keys, or
// double-click for the original width. It resizes the element just before it.

import { useCallback, useEffect, useRef, type KeyboardEvent, type PointerEvent } from "react";
import { clampWidth, COLUMNS, NAV_FOLD_AT, type Column, type ColumnName } from "../../lib/ui/columns";
import { setNavFolded } from "../../lib/ui/useNavFolded";
import { useTranslation } from "../../lib/i18n";

export function ColumnHandle({ column: name }: { column: ColumnName }) {
  const { t } = useTranslation();
  const column: Column = COLUMNS[name];
  const ref = useRef<HTMLDivElement>(null);

  /** Width on screen now, in the column's own unit, and pixels per unit. */
  const measure = useCallback(() => {
    const handle = ref.current!;
    const px = handle.previousElementSibling!.getBoundingClientRect().width;
    const perUnit = column.unit === "%" ? handle.parentElement!.clientWidth / 100 : 1;
    return { width: px / perUnit, perUnit };
  }, [column.unit]);

  const announce = useCallback(() => {
    ref.current?.setAttribute("aria-valuenow", String(Math.round(measure().width)));
  }, [measure]);
  useEffect(announce, [announce]);

  const apply = (value: number) => {
    if (name === "nav") {
      const fold = value < NAV_FOLD_AT;
      setNavFolded(fold);
      if (fold) return;
    }
    document.documentElement.style.setProperty(column.cssVar, clampWidth(column, value) + column.unit);
    announce();
  };

  // Keep what is on screen: CSS may hold a column narrower than asked.
  const save = () => {
    if (name === "nav" && document.documentElement.dataset.nav === "folded") return;
    const width = clampWidth(column, measure().width);
    try {
      window.localStorage.setItem(column.storageKey, String(width));
    } catch {
      // Storage may be blocked: the width then lasts until the page reloads.
    }
    document.documentElement.style.setProperty(column.cssVar, width + column.unit);
  };

  const reset = () => {
    if (name === "nav") setNavFolded(false);
    document.documentElement.style.removeProperty(column.cssVar);
    try {
      window.localStorage.removeItem(column.storageKey);
    } catch {
      // As above.
    }
    announce();
  };

  const onPointerDown = (event: PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const handle = event.currentTarget;
    const startX = event.clientX;
    const { width, perUnit } = measure();
    let moved = false;
    handle.setPointerCapture(event.pointerId);
    const move = (e: globalThis.PointerEvent) => {
      const delta = e.clientX - startX;
      if (!moved && Math.abs(delta) < 3) return;
      moved = true;
      handle.dataset.dragging = "true";
      apply(width + delta / perUnit);
    };
    const end = () => {
      handle.removeEventListener("pointermove", move);
      handle.removeEventListener("pointerup", end);
      handle.removeEventListener("pointercancel", end);
      delete handle.dataset.dragging;
      if (moved) save();
    };
    handle.addEventListener("pointermove", move);
    handle.addEventListener("pointerup", end);
    handle.addEventListener("pointercancel", end);
  };

  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    const direction = event.key === "ArrowLeft" ? -1 : event.key === "ArrowRight" ? 1 : 0;
    if (!direction) return;
    event.preventDefault();
    const { width } = measure();
    if (name === "nav" && width < column.min) {
      if (direction > 0) setNavFolded(false);
    } else if (name === "nav" && direction < 0 && width <= column.min) {
      setNavFolded(true);
    } else {
      apply(width + direction * (column.unit === "%" ? 2 : 16));
      save();
    }
    announce();
  };

  return (
    <div
      ref={ref}
      className="col-handle"
      role="separator"
      aria-orientation="vertical"
      aria-label={t(`columns.${name}`)}
      aria-valuemin={column.min}
      aria-valuemax={column.max}
      title={t("columns.hint")}
      tabIndex={0}
      data-testid={`col-handle-${name}`}
      onPointerDown={onPointerDown}
      onDoubleClick={reset}
      onKeyDown={onKeyDown}
    />
  );
}
