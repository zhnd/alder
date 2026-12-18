import type { SegmentedOption } from "@/components/segmented";

type BaseField = {
  id: string;
  label: string;
  description?: string;
};

export type SettingFieldItem =
  | (BaseField & {
      kind: "segmented";
      value: string;
      options: readonly SegmentedOption[];
      onChange: (value: string) => void;
    })
  | (BaseField & {
      kind: "switch";
      checked: boolean;
      onChange: (checked: boolean) => void;
    })
  | (BaseField & {
      kind: "select";
      value: string;
      options: readonly { value: string; label: string }[];
      onChange: (value: string) => void;
      triggerClassName?: string;
    });

export type SettingFieldGroup = {
  title: string;
  items: readonly SettingFieldItem[];
};
