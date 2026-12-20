import React from 'react';
import { resolveActiveBoundAction } from '../game/hudHelpers';
import {
  DEFAULT_KEYBINDINGS,
  formatKeyCodeLabel,
  type KeyBindings,
} from '../game/keybindings';
import type { AutomapSnapshot } from '../game/scene';
import type { HudSnapshot } from '../game/types';
import { CornerMinimap } from './CornerMinimap';

interface GameHudProps {
  hud: HudSnapshot;
  automap: AutomapSnapshot | null;
  keyBindings?: KeyBindings;
  onToggleInventory: () => void;
  onToggleMap: () => void;
}

export const GameHud: React.FC<GameHudProps> = ({
  hud,
  automap,
  keyBindings = DEFAULT_KEYBINDINGS,
  onToggleInventory,
  onToggleMap,
}) => {
  const menuKeyLabel = formatKeyCodeLabel(keyBindings.menu);
  const interactKeyLabel = formatKeyCodeLabel(keyBindings.interact);
  const mapKeyLabel = formatKeyCodeLabel(keyBindings.map);
  const hpPct = Math.max(0, Math.min(100, (hud.playerHp / Math.max(1, hud.playerMaxHp)) * 100));
  const boundAction = resolveActiveBoundAction(hud);
  const castsPct = boundAction.pct;
  const spellLabel = boundAction.label;
  const boundCountText = boundAction.countText;
  const boundBarGradient = boundAction.barGradient;

  const enemyHpPct = Math.max(0, Math.min(100, (hud.enemyHp / Math.max(1, hud.enemyMaxHp)) * 100));

  const isDungeon = hud.locationMode === 'dungeon';
  const modalActive = Boolean(
    hud.inventoryOpen ||
      hud.mapOpen ||
      hud.worldMapOpen ||
      hud.optionsOpen ||
      hud.npcDialogNpcId ||
      hud.openBuildingId ||
      hud.activeInteriorPatronId ||
      hud.activeGrave ||
      hud.townNoticeOpen ||
      hud.openingLetterOpen ||
      hud.activeDungeonAltarGodId ||
      hud.bazaarModalOpen ||
      hud.cultModalOpen ||
      hud.enchantArmourPickerOpen ||
      hud.amnesiaPickerOpen,
  );
  const showCrosshair = isDungeon && hud.pointerLocked && !modalActive;

  // Single crisp contextual [F] interact line
  const activeInteract =
    hud.nearbyInteractables.length > 0
      ? hud.nearbyInteractables[Math.min(hud.selectedInteractIndex, hud.nearbyInteractables.length - 1)]
      : null;

  let interactText: string | null = null;
  if (activeInteract) {
    interactText = activeInteract.label;
  } else if (isDungeon) {
    if (hud.nearbyCultSanctum) {
      interactText = hud.nearbyCultSanctum.cultName;
    } else if (hud.nearbyBazaarVault) {
      interactText = hud.nearbyBazaarVault.keeperName;
    } else if (hud.nearbyDungeonAltar) {
      interactText = 'ALTAR';
    } else if (hud.nearbyVaultChest && !hud.nearbyVaultChest.opened) {
      interactText = 'CHEST';
    } else if (hud.nearbyDoor) {
      interactText = hud.nearbyDoor.open ? 'CLOSE DOOR' : 'OPEN DOOR';
    } else if (hud.nearAbyssGate) {
      interactText = 'ABYSSAL RIFT';
    } else if (hud.nearUpstairs) {
      interactText = 'ASCEND';
    } else if (hud.nearDownstairs) {
      interactText = hud.isOpeningDungeon
        ? 'EXIT TO SURFACE'
        : hud.stairsUnlocked
          ? 'DESCEND'
          : 'SEALED';
    }
  }

  return (
    <div className="pointer-events-none fixed inset-0 z-20 select-none overflow-hidden">
      {/* Crisp stepped PS1 hit & shield flash feedback (no soft radial gradients) */}
      {hud.hurtFlashTimer > 0.01 && (() => {
        const step = hud.hurtFlashTimer > 0.24 ? 3 : hud.hurtFlashTimer > 0.12 ? 2 : 1;
        const borderPx = step === 3 ? 10 : step === 2 ? 7 : 4;
        const tintAlpha = step === 3 ? 0.24 : step === 2 ? 0.14 : 0.06;
        const edgeAlpha = step === 3 ? 0.88 : step === 2 ? 0.62 : 0.34;
        return (
          <div
            data-testid="psx-hurt-flash"
            className="absolute inset-0"
            style={{
              backgroundColor: `rgba(184, 24, 30, ${tintAlpha})`,
              boxShadow: `inset 0 0 0 ${borderPx}px rgba(224, 48, 52, ${edgeAlpha})`,
            }}
          />
        );
      })()}
      {hud.shieldBlockFlashTimer > 0.01 && (() => {
        const step = hud.shieldBlockFlashTimer > 0.2 ? 2 : 1;
        return (
          <div
            data-testid="psx-shield-flash"
            className="absolute inset-0"
            style={{
              backgroundColor: `rgba(180, 214, 242, ${step === 2 ? 0.14 : 0.06})`,
              boxShadow: `inset 0 0 0 ${step === 2 ? 6 : 3}px rgba(208, 232, 250, ${step === 2 ? 0.68 : 0.36})`,
            }}
          />
        );
      })()}

      {/* TOP-LEFT: Beveled Stone HP & Active Spell Box + Clear Level-Up Alert (hidden while a shop/dialogue modal is open so it never sits behind the buy text) */}
      <div className="absolute top-4 left-4 flex flex-col gap-2">
        {!modalActive && (
        <button
          type="button"
          onClick={onToggleInventory}
          title={`Menu [${menuKeyLabel}]`}
          className="pointer-events-auto kf-window w-[298px] px-3.5 py-2.5 text-left cursor-pointer hover:brightness-105"
        >
          {/* HP Row */}
          <div className="kf-tall flex items-baseline justify-between text-[34px] leading-[0.92] text-[#eef2f6] kf-text-shadow">
            <span>HP</span>
            <span>
              {Math.max(0, Math.round(hud.playerHp))}/{Math.max(1, Math.round(hud.playerMaxHp))}
            </span>
          </div>
          <div className="kf-bar-track mt-1 mb-2.5 h-[9px] w-full overflow-hidden">
            <div
              className="h-full transition-[width] duration-100"
              style={{
                width: `${hpPct}%`,
                background:
                  hpPct < 25
                    ? 'linear-gradient(180deg, #e04646 0%, #9c1a1e 100%)'
                    : 'linear-gradient(180deg, #c9383c 0%, #8f1d22 100%)',
              }}
            />
          </div>

          {/* Active Bound Spell or Quick-Item Row */}
          <div
            data-testid="hud-bound-action-row"
            className={`kf-tall flex items-baseline justify-between gap-2 text-[27px] leading-[0.95] kf-text-shadow ${
              boundAction.kind === 'item' ? 'text-[#bbf7d0]' : 'text-[#dce8f8]'
            }`}
          >
            <span data-testid="hud-bound-action-label" className="truncate">
              {spellLabel}
            </span>
            <span data-testid="hud-bound-action-count" className="shrink-0">
              {boundCountText}
            </span>
          </div>
          {boundAction.showBar && (
            <div
              data-testid="hud-bound-spell-bar"
              className="kf-bar-track mt-1 h-[8px] w-full overflow-hidden"
            >
              <div
                className="h-full transition-[width] duration-100"
                style={{
                  width: `${castsPct}%`,
                  background: boundBarGradient,
                }}
              />
            </div>
          )}

          {hud.weaponRanged && (
            <div
              data-testid="hud-arrows-row"
              className="kf-tall font-normal mt-2 pt-1.5 border-t border-white/15 flex items-baseline justify-between gap-2 text-[26px] leading-[0.95] kf-text-shadow text-[#eef2f6]"
            >
              <span>ARROWS</span>
              <span data-testid="hud-arrows-count" className="shrink-0">
                {Math.max(0, Math.floor(hud.playerAmmo))}
              </span>
            </div>
          )}
        </button>
        )}

        {/* Always-visible Active Buffs & Debuffs Strip (e.g. Repel Missiles, Haste, Poison) */}
        {hud.statuses.length > 0 && (
          <div
            data-testid="hud-active-statuses"
            className="flex flex-wrap gap-2 max-w-[380px]"
          >
            {hud.statuses.map((st) => {
              const sec = Math.max(1, Math.ceil(st.timer));
              return (
                <div
                  key={st.id}
                  data-testid={`hud-status-${st.id}`}
                  className={`kf-window-solid px-3 py-1.5 flex items-center border ${
                    st.positive
                      ? 'border-[#67e8f9]/65 bg-[#12222c]/90 text-[#e0f7fa]'
                      : 'border-[#f87171]/70 bg-[#2b1418]/92 text-[#fecaca]'
                  }`}
                >
                  <span className="kf-tall font-normal text-[24px] leading-none uppercase tracking-[0.06em] kf-text-shadow">
                    {st.label} {sec}s
                  </span>
                </div>
              );
            })}
          </div>
        )}

        {/* Clear Level-Up Notification Banner in unified slate palette */}
        {hud.pendingStatPoints > 0 && !modalActive && (
          <button
            type="button"
            data-testid="level-up-hud-banner"
            onClick={onToggleInventory}
            className="pointer-events-auto kf-window-solid w-[240px] px-3.5 py-2.5 text-left cursor-pointer hover:brightness-110"
            style={{
              borderColor: '#cbd5e1',
              backgroundColor: 'rgba(38, 46, 58, 0.92)',
            }}
          >
            <div className="kf-tall text-[28px] leading-none tracking-[0.08em] text-[#f8fafc] kf-text-shadow">
              LEVEL UP · LV {hud.stats.xl}
            </div>
            <div className="kf-pixel mt-1 text-[16px] leading-tight text-[#cbd5e1] kf-text-shadow">
              +{hud.pendingStatPoints} STAT {hud.pendingStatPoints === 1 ? 'PT' : 'PTS'} · [{menuKeyLabel}]
            </div>
          </button>
        )}
      </div>

      {/* TOP-RIGHT: Compact Cool-Slate PSX Minimap */}
      {!modalActive && (
        <div className="absolute top-4 right-4">
          <CornerMinimap
            snapshot={automap}
            exploredPct={hud.exploredPct}
            gigaCountdownSec={hud.gigaCountdownSec}
            gigaActive={hud.gigaActive}
            isAmbush={hud.isAmbush}
            mapKeyLabel={mapKeyLabel}
            onOpenFullMap={onToggleMap}
          />
        </div>
      )}

      {/* TOP-CENTER: Minimal Engaged Enemy Bar */}
      {isDungeon && hud.enemyVisible && hud.activeEnemyName && (
        <div className="absolute top-5 left-1/2 -translate-x-1/2 flex flex-col items-center">
          <div className="kf-pixel text-[24px] tracking-[0.08em] text-[#f0f3f6] kf-text-shadow">
            {hud.activeEnemyName}
          </div>
          <div className="kf-bar-track mt-1 h-[9px] w-[260px] overflow-hidden">
            <div
              className="h-full transition-[width] duration-75"
              style={{
                width: `${enemyHpPct}%`,
                background: hud.enemyIsGiga
                  ? 'linear-gradient(180deg, #ff3858 0%, #9e0f24 100%)'
                  : 'linear-gradient(180deg, #cf3c3c 0%, #851c20 100%)',
              }}
            />
          </div>
        </div>
      )}

      {/* Critical Ascent Alert (Follower uses a single spawn warning only) */}
      {isDungeon && hud.ascentActive && (
        <div className="chaser-alert-pulse absolute top-18 left-1/2 -translate-x-1/2 border px-4 py-1.5 kf-pixel text-[19px] tracking-[0.12em] text-[#f1f5f9] kf-text-shadow">
          ASCEND — ESCAPE THE VAULT
        </div>
      )}

      {/* Subtle Center Aim Dot in Dungeon */}
      {showCrosshair && (
        <div className="absolute top-1/2 left-1/2 -translate-x-1/2 -translate-y-1/2">
          <div
            className="h-[5px] w-[5px]"
            style={{
              backgroundColor: hud.hitMarkerTimer > 0 ? '#ff5252' : 'rgba(232, 238, 244, 0.72)',
              boxShadow: '1px 1px 0 rgba(0,0,0,0.85)',
            }}
          />
        </div>
      )}

      {/* Brief Floating Whisper / Event Line */}
      {!modalActive &&
      ((hud.feedTimer > 0.05 && hud.feedText) || (hud.whisperTimer > 0.05 && hud.whisperText)) ? (
        <div className="absolute bottom-22 left-1/2 -translate-x-1/2 max-w-[780px] px-4 text-center">
          <div className="kf-dialogue-text text-[25px]">
            {hud.feedTimer > 0.05 && hud.feedText ? hud.feedText : hud.whisperText}
          </div>
        </div>
      ) : null}

      {/* Minimal Floating Contextual Interact Prompt */}
      {!modalActive && interactText && (
        <div className="absolute bottom-8 left-1/2 -translate-x-1/2 text-center">
          <span className="kf-dialogue-text text-[26px] tracking-[0.06em]">
            [{interactKeyLabel}] {interactText}
            {hud.nearbyInteractables.length > 1 ? '  [TAB]' : ''}
          </span>
        </div>
      )}
    </div>
  );
};
