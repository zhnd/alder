"use client";

import dynamic from "next/dynamic";

import type { EditableCodeViewProps } from "./inner";

export type { EditableCodeViewProps };

export const EditableCodeView = dynamic<EditableCodeViewProps>(
  () => import("./inner").then((m) => m.EditableCodeViewInner),
  { ssr: false },
);
