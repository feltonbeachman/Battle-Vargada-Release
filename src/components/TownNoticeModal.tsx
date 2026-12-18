import React from 'react';
import type { HudSnapshot } from '../game/types';

interface TownNoticeModalProps {
  hud: HudSnapshot;
  onClose: () => void;
}

export const TownNoticeModal: React.FC<TownNoticeModalProps> = ({
  hud,
  onClose,
}) => {
  if (!hud.townNoticeOpen) return null;

  const lore = hud.townLore;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={hud.currentSettlement.name}
      data-testid="town-notice-modal"
      className="fixed inset-0 z-40 flex items-center justify-center p-4 select-none"
      style={{ background: 'rgba(6, 8, 12, 0.84)' }}
      onClick={onClose}
    >
      <div
        className="kf-window-solid w-[min(92vw,520px)] overflow-hidden text-[#dce4ee]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-white/25 bg-[#141921] px-5 py-3">
          <div className="kf-tall text-3xl text-[#f3f6fa] uppercase">
            {hud.currentSettlement.name}
          </div>
          <button
            type="button"
            onClick={onClose}
            className="kf-btn px-5 py-1.5 text-lg uppercase cursor-pointer"
          >
            LEAVE
          </button>
        </div>

        <div className="p-5 bg-[#171d26]">
          <p className="kf-pixel text-lg leading-relaxed text-[#dce4ee]">
            {lore.history}
          </p>
        </div>
      </div>
    </div>
  );
};
