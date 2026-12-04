import type React from 'react';
import { Embed, toElement } from '@oxy.so/bloom-language/core';
import { SidebarFooterControls } from './SidebarFooterControls.generated';

export function sidebarFooterControls({
  create,
  search,
  account,
}: {
  create: React.ReactNode;
  search: React.ReactNode;
  account: React.ReactNode;
}) {
  return toElement(
    SidebarFooterControls({
      createAction: Embed(create),
      searchAction: Embed(search),
      account: Embed(account),
    }),
  );
}
