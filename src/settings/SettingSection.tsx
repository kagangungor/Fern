import type { ReactNode } from "react";
import { SettingGroup } from "./SettingGroup";

type Props = {
  id: string;
  title: ReactNode;
  defaultOpen?: boolean;
  collapsible?: boolean;
  children: ReactNode;
};

export function SettingSection({ id, title, defaultOpen = true, collapsible = false, children }: Props) {
  return (
    <SettingGroup id={id} title={title} collapsible={collapsible} defaultOpen={defaultOpen}>
      {children}
    </SettingGroup>
  );
}
