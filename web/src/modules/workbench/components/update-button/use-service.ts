import { useState } from "react";
import { toast } from "sonner";

import { api } from "@/api";
import { askUser } from "@/lib/dialog";
import { usePreferences } from "@/lib/state/preferences";
import { useDraftStore } from "@/modules/files/draft-store";

import { useUpdate } from "../../update-store";

export function useService() {
  const update = useUpdate((s) => s.update);
  const [restarting, setRestarting] = useState(false);
  const restart = () => {
    if (restarting) return;
    void (async () => {
      const store = useDraftStore.getState();
      store.flushActive();
      if (store.active && usePreferences.getState().autoSave !== "off") {
        await store.active.save(true);
      }
      useDraftStore.getState().flushActive();
      const count = Object.keys(useDraftStore.getState().drafts).length;
      if (count > 0) {
        const ok = await askUser(
          `有 ${count} 个文件的修改尚未保存。重启更新前会自动暂存草稿，更新后重新打开 Alder 时恢复。`,
          {
            title: "重启以更新 Alder？",
            kind: "warning",
            okLabel: "重启并更新（保留草稿）",
            cancelLabel: "取消",
          },
        );
        if (!ok) return;
      }
      setRestarting(true);
      // Let any final persist write reach state_set before process restart
      await new Promise((r) => window.setTimeout(r, 30));
      api.restartToUpdate().catch((e: unknown) => {
        setRestarting(false);
        toast.error("更新失败", { description: e instanceof Error ? e.message : String(e) });
      });
    })();
  };
  return { update, restarting, restart };
}
