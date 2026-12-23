// @vitest-environment jsdom

import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { useState, type ReactNode } from "react";
import { afterEach, describe, expect, it } from "vitest";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSub,
  DropdownMenuSubContent,
  DropdownMenuSubTrigger,
  DropdownMenuTrigger,
} from "./dropdown-menu";
import { CompactViewportOverrideProvider } from "./hooks/use-compact-viewport";

const WINDOW_HEIGHT_CAP =
  "max-h-[min(var(--radix-dropdown-menu-content-available-height),calc(100dvh-0.5rem))]";

function manyItems(prefix: string) {
  return Array.from({ length: 40 }, (_, index) => (
    <DropdownMenuItem key={index}>{`${prefix} ${index}`}</DropdownMenuItem>
  ));
}

function renderMenu(children: ReactNode, isCompactViewport = false) {
  render(
    <CompactViewportOverrideProvider isCompactViewport={isCompactViewport}>
      <DropdownMenu defaultOpen modal={false}>
        <DropdownMenuTrigger>Palette</DropdownMenuTrigger>
        {children}
      </DropdownMenu>
    </CompactViewportOverrideProvider>,
  );
}

afterEach(() => {
  cleanup();
});

describe("DropdownMenuContent", () => {
  it("stops a long menu at the window edge and scrolls it instead of clipping the lower items", () => {
    renderMenu(
      <DropdownMenuContent>{manyItems("Palette")}</DropdownMenuContent>,
    );

    const menu = screen.getByRole("menu", { name: "Palette" });
    expect(menu.className).toContain(WINDOW_HEIGHT_CAP);
    expect(menu.className).toContain("overflow-y-auto");
    expect(menu.className).toContain("overscroll-contain");
    expect(menu.className).not.toContain("overflow-hidden");
  });

  it("stops a long submenu at the window edge and scrolls it", () => {
    renderMenu(
      <DropdownMenuContent>
        <DropdownMenuSub open>
          <DropdownMenuSubTrigger>Move to</DropdownMenuSubTrigger>
          <DropdownMenuSubContent>{manyItems("Folder")}</DropdownMenuSubContent>
        </DropdownMenuSub>
      </DropdownMenuContent>,
    );

    const submenu = screen.getByRole("menu", { name: "Move to" });
    expect(submenu.className).toContain(WINDOW_HEIGHT_CAP);
    expect(submenu.className).toContain("overflow-y-auto");
    expect(submenu.className).not.toContain("overflow-hidden");
  });

  it("keeps a caller's own height and inner scroll area so the menu does not scroll twice", () => {
    renderMenu(
      <DropdownMenuContent className="flex max-h-72 flex-col overflow-hidden">
        <div className="min-h-0 flex-1 overflow-y-auto">
          {manyItems("Option")}
        </div>
      </DropdownMenuContent>,
    );

    const menu = screen.getByRole("menu", { name: "Palette" });
    expect(menu.className).toContain("max-h-72");
    expect(menu.className).toContain("overflow-hidden");
    expect(menu.className).not.toContain(WINDOW_HEIGHT_CAP);
    expect(menu.className).not.toContain("overflow-y-auto");
  });

  it("leaves the phone drawer's own scrolling alone", async () => {
    renderMenu(
      <DropdownMenuContent>{manyItems("Palette")}</DropdownMenuContent>,
      true,
    );

    const list = (await screen.findByText("Palette 0")).parentElement;
    expect(list?.className).toContain("overflow-y-auto");
    expect(list?.className).not.toContain(WINDOW_HEIGHT_CAP);
  });

  it("lets a phone drawer item keep the focus it moved elsewhere", async () => {
    function Harness({ moveFocus }: { moveFocus: boolean }) {
      const [open, setOpen] = useState(false);
      return (
        <CompactViewportOverrideProvider isCompactViewport>
          <input aria-label="Composer" />
          <DropdownMenu open={open} onOpenChange={setOpen} modal={false}>
            <DropdownMenuTrigger>Actions</DropdownMenuTrigger>
            <DropdownMenuContent>
              <DropdownMenuItem
                onSelect={() => {
                  if (moveFocus) screen.getByLabelText("Composer").focus();
                }}
              >
                Add to chat
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </CompactViewportOverrideProvider>
      );
    }

    for (const moveFocus of [true, false]) {
      const view = render(<Harness moveFocus={moveFocus} />);
      const trigger = screen.getByText("Actions");
      trigger.focus();
      fireEvent.pointerDown(trigger, { button: 0, pointerType: "mouse" });
      fireEvent.click(trigger);
      const item = await screen.findByText("Add to chat");
      await act(async () => {
        fireEvent.click(item);
      });
      expect(document.activeElement).toBe(
        moveFocus ? screen.getByLabelText("Composer") : trigger,
      );
      view.unmount();
    }
  });
});
