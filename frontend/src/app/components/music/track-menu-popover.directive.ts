import { Directive, ElementRef, afterRenderEffect, effect, inject, input } from '@angular/core';
import { MenuTrigger } from '@angular/aria/menu';

@Directive({
  selector: '[trackMenuPopover]',
  host: { '(toggle)': 'syncNativeClose()' }
})
export class TrackMenuPopover {
  readonly trackMenuPopover = input.required<MenuTrigger<string>>();
  private readonly panel = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  constructor() {
    effect(() => {
      const trigger = this.trackMenuPopover();
      if (!trigger.expanded()) {
        this.panel.hidePopover();
        return;
      }

      this.panel.showPopover();
    });

    afterRenderEffect(() => {
      const trigger = this.trackMenuPopover();
      if (!trigger.expanded() || !this.panel.matches(':popover-open')) return;

      const anchor = trigger.element.getBoundingClientRect();
      const { offsetWidth: width, offsetHeight: height } = this.panel;
      this.panel.style.left = Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)) + 'px';
      this.panel.style.top = (anchor.bottom + height + 12 <= window.innerHeight
        ? anchor.bottom + 4 : Math.max(8, anchor.top - height - 4)) + 'px';
    });
  }

  syncNativeClose(): void {
    if (!this.panel.matches(':popover-open')) this.trackMenuPopover().close();
  }
}
