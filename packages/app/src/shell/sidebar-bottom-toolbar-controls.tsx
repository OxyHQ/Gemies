import type React from 'react';
import { Embed, toElement } from '@oxy.so/bloom-language/core';
import { SidebarBottomToolbarControls } from './SidebarBottomToolbarControls.generated';

export function sidebarBottomToolbarControls({
  create,
  search,
  account,
}: {
  create: React.ReactNode;
  search: React.ReactNode;
  account: React.ReactNode;
}) {
  return toElement(
    SidebarBottomToolbarControls({
      createAction: Embed(create),
      searchAction: Embed(search),
      account: Embed(account),
    }),
  );
}
