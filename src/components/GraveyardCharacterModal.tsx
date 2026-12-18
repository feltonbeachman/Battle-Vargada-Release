import React, { useEffect, useState } from 'react';
import { GODS, MAX_SKILL_LEVEL, SKILL_SPECS, getItemDef } from '../game/content';
import { getGodIconUrl, getItemIconUrl } from '../game/icons';
import { getPietyStars } from '../game/simulation';
import type {
  EnchantableArmourSlot,
  EquipSlotKey,
  GraveyardEntry,
  ItemDef,
  PlayerEquipment,
  SkillId,
} from '../game/types';
import { ItemTooltip, type HoverTooltipState } from './ItemTooltip';
import { PlayerDoll3D } from './PlayerDoll3D';
import { RESIST_HELP, STAT_HELP, StatTooltip, type InfoTooltipState } from './StatTooltip';

interface GraveyardCharacterModalProps {
  entry: GraveyardEntry;
  onClose: () => void;
}

const LEFT_EQUIP_SLOTS: { key: EquipSlotKey; label: string }[] = [
  { key: 'headId', label: 'HEAD' },
  { key: 'bodyId', label: 'BODY' },
  { key: 'legsId', label: 'LEGS' },
  { key: 'cloakId', label: 'CLOAK' },
  { key: 'glovesId', label: 'HANDS' },
  { key: 'bootsId', label: 'BOOTS' },
];

const RIGHT_EQUIP_SLOTS: { key: EquipSlotKey; label: string }[] = [
  { key: 'weaponId', label: 'WEAPON' },
  { key: 'shieldId', label: 'SHIELD' },
  { key: 'amuletId', label: 'AMULET' },
  { key: 'ringId', label: 'RING 1' },
  { key: 'ring2Id', label: 'RING 2' },
  { key: 'talismanId', label: 'TALISMAN' },
];

const SKILL_CATEGORIES: { id: string; label: string; color: string; skills: SkillId[] }[] = [
  {
    id: 'combat',
    label: 'WEAPONS & COMBAT',
    color: '#fca5a5',
    skills: ['fighting', 'shortBlades', 'longBlades', 'axes', 'macesFlails', 'polearms', 'staves', 'ranged'],
  },
  {
    id: 'defense',
    label: 'DEFENSE & ARTIFICE',
    color: '#86efac',
    skills: ['armour', 'dodging', 'shields', 'stealth', 'evocations', 'shapeshifting'],
  },
  {
    id: 'magic',
    label: 'MAGIC SCHOOLS',
    color: '#93c5fd',
    skills: ['spellcasting', 'conjurations', 'fireMagic', 'iceMagic', 'hexes', 'necromancy', 'translocations'],
  },
];

const EMPTY_EQUIPMENT: PlayerEquipment = {
  weaponId: '',
  shieldId: null,
  headId: null,
  bodyId: null,
  legsId: null,
  cloakId: null,
  glovesId: null,
  bootsId: null,
  amuletId: null,
  ringId: null,
  ring2Id: null,
  talismanId: null,
  equippedSpellId: null,
  equippedQuickItemId: null,
};

function formatPips(n: number): string {
  if (n <= 0) return '0';
  return '+'.repeat(Math.min(3, n));
}

function hashSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) || 1996;
}

function isArmourEnchantSlot(key: EquipSlotKey): key is EnchantableArmourSlot {
  return (
    key === 'headId' ||
    key === 'bodyId' ||
    key === 'legsId' ||
    key === 'cloakId' ||
    key === 'glovesId' ||
    key === 'bootsId' ||
    key === 'shieldId'
  );
}

export const GraveyardCharacterModal: React.FC<GraveyardCharacterModalProps> = ({
  entry,
  onClose,
}) => {
  const [itemTip, setItemTip] = useState<HoverTooltipState | null>(null);
  const [statTip, setStatTip] = useState<InfoTooltipState | null>(null);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.code === 'Escape' || e.code === 'KeyG' || e.code === 'KeyC') {
        e.preventDefault();
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [onClose]);

  const equipment: PlayerEquipment = entry.equipment
    ? { ...EMPTY_EQUIPMENT, ...entry.equipment }
    : EMPTY_EQUIPMENT;
  const stats = entry.stats ?? null;
  const activeGod = entry.godId && entry.godId !== 'none' ? GODS[entry.godId] ?? null : null;
  const piety = Math.max(0, Math.round(entry.piety ?? 0));
  const pietyStars = activeGod ? getPietyStars(piety) : 0;
  const skillLevels = entry.skills ?? null;
  const appearanceSeed = hashSeed(`${entry.id}:${entry.heroName}`);

  const showItemTip = (def: ItemDef, e: React.MouseEvent) => {
    setStatTip(null);
    setItemTip({ item: def, x: e.clientX, y: e.clientY, equipped: true });
  };

  const showStatTip = (key: keyof typeof STAT_HELP, value: string, e: React.MouseEvent) => {
    const info = STAT_HELP[key];
    setItemTip(null);
    setStatTip({
      title: info.title,
      value,
      description: info.description,
      details: info.details,
      accentColor: info.accentColor,
      x: e.clientX,
      y: e.clientY,
    });
  };

  const showResistTip = (key: keyof typeof RESIST_HELP, value: string, e: React.MouseEvent) => {
    const info = RESIST_HELP[key];
    setItemTip(null);
    setStatTip({
      title: info.title,
      value,
      description: info.description,
      details: info.details,
      accentColor: info.accentColor,
      x: e.clientX,
      y: e.clientY,
    });
  };

  const showSkillTip = (skillId: SkillId, e: React.MouseEvent) => {
    const spec = SKILL_SPECS[skillId];
    const lvl = skillLevels?.[skillId] ?? 0;
    setItemTip(null);
    setStatTip({
      title: spec.name.toUpperCase(),
      value: `${lvl.toFixed(1)} / ${MAX_SKILL_LEVEL}`,
      description: spec.summary,
      accentColor: '#93c5fd',
      x: e.clientX,
      y: e.clientY,
    });
  };

  const showGodTip = (e: React.MouseEvent) => {
    if (!activeGod) return;
    setItemTip(null);
    setStatTip({
      title: activeGod.name.toUpperCase(),
      value: `${pietyStars}★ (${piety}/200)`,
      subtitle: activeGod.title.toUpperCase(),
      description: activeGod.passiveText,
      details: [`Piety source: ${activeGod.pietySourceText}`],
      accentColor: activeGod.color,
      x: e.clientX,
      y: e.clientY,
    });
  };

  const primaryStats: { key: keyof typeof STAT_HELP; label: string; value: string; color: string }[] = [
    { key: 'str', label: 'STR', value: stats ? String(stats.str) : '—', color: '#f8fafc' },
    { key: 'dex', label: 'DEX', value: stats ? String(stats.dex) : '—', color: '#86efac' },
    { key: 'int', label: 'INT', value: stats ? String(stats.int) : '—', color: '#7dd3fc' },
  ];

  const defenseStats: { key: keyof typeof STAT_HELP; label: string; value: string; color: string }[] = [
    { key: 'ac', label: 'AC', value: stats ? String(stats.ac) : '—', color: '#e2e8f0' },
    { key: 'ev', label: 'EV', value: stats ? String(stats.ev) : '—', color: '#60a5fa' },
    { key: 'sh', label: 'SH', value: stats ? String(stats.sh) : '—', color: '#cbd5e1' },
    { key: 'mr', label: 'MR', value: stats ? String(stats.mr) : '—', color: '#d8b4fe' },
  ];

  const resistStats: {
    key: keyof typeof RESIST_HELP;
    label: string;
    value: string;
    active: boolean;
    color: string;
  }[] = [
    {
      key: 'rF',
      label: 'rF',
      value: stats ? formatPips(stats.fireRes ?? 0) : '—',
      active: Boolean(stats && (stats.fireRes ?? 0) > 0),
      color: '#fb923c',
    },
    {
      key: 'rC',
      label: 'rC',
      value: stats ? formatPips(stats.coldRes ?? 0) : '—',
      active: Boolean(stats && (stats.coldRes ?? 0) > 0),
      color: '#60a5fa',
    },
    {
      key: 'rN',
      label: 'rN',
      value: stats ? formatPips(stats.negRes ?? 0) : '—',
      active: Boolean(stats && (stats.negRes ?? 0) > 0),
      color: '#c084fc',
    },
    {
      key: 'rE',
      label: 'rE',
      value: stats ? (stats.elecRes ? '+' : '0') : '—',
      active: Boolean(stats?.elecRes),
      color: '#fde047',
    },
    {
      key: 'rP',
      label: 'rP',
      value: stats ? (stats.poisonRes ? '+' : '0') : '—',
      active: Boolean(stats?.poisonRes),
      color: '#4ade80',
    },
    {
      key: 'rCorr',
      label: 'rCorr',
      value: stats ? (stats.corrRes ? '+' : '0') : '—',
      active: Boolean(stats?.corrRes),
      color: '#a3e635',
    },
  ];

  const renderSlot = ({ key, label }: { key: EquipSlotKey; label: string }) => {
    const itemId = equipment[key] ?? null;
    const def = itemId ? getItemDef(itemId) : null;
    const enchantPlus =
      key === 'weaponId'
        ? entry.weaponEnchant ?? 0
        : isArmourEnchantSlot(key)
          ? entry.armourSlotEnchants?.[key] ?? 0
          : 0;

    return (
      <div
        key={key}
        data-testid={`graveyard-equip-slot-${key}`}
        onMouseEnter={(e) => def && showItemTip(def, e)}
        onMouseMove={(e) => def && showItemTip(def, e)}
        onMouseLeave={() => setItemTip(null)}
        className={`flex w-full items-center gap-2 px-2 py-1.5 text-left border ${
          def
            ? 'border-white/30 bg-black/35 cursor-help hover:border-white/75 hover:bg-white/10'
            : 'border-white/15 bg-black/20 opacity-75'
        }`}
      >
        {def ? (
          <img
            src={getItemIconUrl(def.id)}
            alt={def.name}
            className="h-8 w-8 shrink-0 object-contain pixel-canvas bg-black/40 p-0.5 border border-white/20"
          />
        ) : (
          <div className="h-8 w-8 shrink-0 border border-dashed border-white/20 bg-black/30" />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex items-center justify-between gap-1">
            <span className="kf-pixel text-[13px] leading-none tracking-[0.06em] text-[#94a3b8]">
              {label}
            </span>
            {def && enchantPlus > 0 && (
              <span className="kf-pixel text-[12px] leading-none text-[#86efac]">
                +{enchantPlus}
              </span>
            )}
          </div>
          <div
            className={`kf-tall mt-0.5 text-[21px] leading-none uppercase truncate ${
              def ? 'text-[#f4f7fa]' : 'text-[#64748b]'
            }`}
          >
            {def ? def.name : 'EMPTY'}
          </div>
        </div>
      </div>
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={`${entry.heroName} Gear, Stats, Deity and Skills`}
      data-testid="graveyard-character-modal"
      className="pointer-events-auto fixed inset-0 z-[60] flex items-center justify-center p-3 sm:p-5 select-none"
      style={{ backgroundColor: 'rgba(6, 8, 12, 0.86)' }}
      onClick={onClose}
    >
      <div
        className="kf-window-solid flex w-full max-w-[1260px] max-h-[90vh] flex-col overflow-hidden"
        style={{ backgroundColor: 'rgba(46, 51, 59, 0.96)' }}
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b-2 border-black/55 bg-black/35 px-5 py-3">
          <div className="min-w-0 flex flex-wrap items-center gap-3">
            <h2 className="kf-tall text-[32px] leading-none tracking-[0.08em] text-[#f4f7fa] uppercase kf-text-shadow truncate">
              {entry.heroName} — LV {entry.xl}
            </h2>
            {entry.victory && (
              <span
                data-testid="graveyard-modal-victory-badge"
                className="px-2.5 py-0.5 border border-[#eab308] bg-[#362c14] kf-tall text-[20px] leading-none uppercase text-[#fde047]"
              >
                ★ VICTORY
              </span>
            )}
            {typeof entry.elapsedSec === 'number' && entry.elapsedSec > 0 && (
              <span
                data-testid="graveyard-modal-time"
                className="kf-tall text-xl leading-none text-[#94a3b8] tabular-nums"
              >
                TIME {Math.floor(entry.elapsedSec / 60)}:{String(entry.elapsedSec % 60).padStart(2, '0')}
              </span>
            )}
          </div>
          <button
            type="button"
            data-testid="graveyard-character-back-btn"
            onClick={onClose}
            className="kf-btn kf-tall px-5 py-1.5 text-[24px] leading-none uppercase cursor-pointer shrink-0"
          >
            BACK
          </button>
        </div>

        {/* Body: C-style Gear, Stats, Deity & Skills Breakdown */}
        <div className="flex-1 min-h-0 overflow-y-auto p-4">
          <div className="flex flex-col lg:flex-row gap-4 items-stretch">
            {/* LEFT: 12 Gear Slots flanking enlarged 3D Equipment Doll */}
            <div className="lg:w-[55%] w-full flex flex-col gap-2">
              <div className="grid h-[540px] lg:h-[600px] grid-cols-[minmax(140px,0.88fr)_minmax(240px,1.55fr)_minmax(140px,0.88fr)] gap-2.5 items-stretch">
                <div className="flex flex-col justify-between gap-2">
                  {LEFT_EQUIP_SLOTS.map(renderSlot)}
                </div>

                <div className="h-full flex items-center justify-center overflow-hidden bg-[#181c24] border border-white/20">
                  <PlayerDoll3D
                    equipment={equipment}
                    appearanceSeed={appearanceSeed}
                    gender={entry.heroGender}
                    zoom={1.04}
                    className="h-full w-full min-h-0"
                  />
                </div>

                <div className="flex flex-col justify-between gap-2">
                  {RIGHT_EQUIP_SLOTS.map(renderSlot)}
                </div>
              </div>
            </div>

            {/* RIGHT: MAX HP + Deity, Core Stats & Resistances, Skills Breakdown */}
            <div className="lg:w-[45%] flex flex-col gap-3 border-t lg:border-t-0 lg:border-l border-white/20 pt-3 lg:pt-0 lg:pl-4 min-w-0">
              {/* Top Row: MAX HP + DEITY */}
              <div className="grid grid-cols-1 sm:grid-cols-[120px_1fr] gap-2">
                <div
                  onMouseEnter={(e) =>
                    entry.maxHp && showStatTip('hp', `${entry.maxHp}`, e)
                  }
                  onMouseMove={(e) =>
                    entry.maxHp && showStatTip('hp', `${entry.maxHp}`, e)
                  }
                  onMouseLeave={() => setStatTip(null)}
                  className="border border-white/20 bg-black/30 px-3 py-2 cursor-help hover:border-white/60 flex flex-col justify-center"
                >
                  <div className="kf-pixel text-[14px] leading-none text-[#fca5a5]">MAX HP</div>
                  <div className="kf-tall text-[32px] leading-none text-[#f8fafc] kf-text-shadow mt-1">
                    {entry.maxHp ? entry.maxHp : '—'}
                  </div>
                </div>

                <div
                  data-testid="graveyard-deity-box"
                  onMouseEnter={showGodTip}
                  onMouseMove={showGodTip}
                  onMouseLeave={() => setStatTip(null)}
                  className={`border border-white/20 bg-black/30 px-3 py-2 flex items-center justify-between gap-2.5 min-w-0 ${
                    activeGod ? 'cursor-help hover:border-white/60' : ''
                  }`}
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    {activeGod ? (
                      <img
                        src={getGodIconUrl(activeGod.id)}
                        alt={activeGod.name}
                        className="h-10 w-10 shrink-0 object-contain pixel-canvas border border-white/20 bg-black/40 p-0.5"
                      />
                    ) : (
                      <div className="h-10 w-10 shrink-0 border border-dashed border-white/20 bg-black/30" />
                    )}
                    <div className="min-w-0">
                      <div className="kf-pixel text-[13px] leading-none tracking-[0.08em] text-[#94a3b8]">
                        DEITY
                      </div>
                      <div
                        className="kf-tall text-[26px] leading-none uppercase truncate mt-0.5"
                        style={{ color: activeGod ? activeGod.color : '#94a3b8' }}
                      >
                        {activeGod ? activeGod.name : 'NONE'}
                      </div>
                    </div>
                  </div>
                  {activeGod && (
                    <div className="text-right shrink-0">
                      <div className="kf-tall text-[22px] leading-none text-[#facc15] kf-text-shadow">
                        {'★'.repeat(pietyStars)}
                        {'☆'.repeat(Math.max(0, 6 - pietyStars))}
                      </div>
                      <div className="kf-pixel text-[12px] leading-none text-[#cbd5e1] mt-1">
                        PIETY {piety} / 200
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Stats & Resistances */}
              <div className="space-y-2">
                <div className="grid grid-cols-7 gap-1.5">
                  {primaryStats.map((s) => (
                    <div
                      key={s.key}
                      data-testid={`graveyard-stat-${s.key}`}
                      onMouseEnter={(e) => showStatTip(s.key, s.value, e)}
                      onMouseMove={(e) => showStatTip(s.key, s.value, e)}
                      onMouseLeave={() => setStatTip(null)}
                      className="flex flex-col items-center justify-center border border-white/25 bg-black/35 py-1.5 cursor-help hover:border-white/80 hover:bg-white/10"
                    >
                      <span className="kf-pixel text-[15px] leading-none" style={{ color: s.color }}>
                        {s.label}
                      </span>
                      <span className="kf-tall mt-0.5 text-[32px] leading-none text-white kf-text-shadow">
                        {s.value}
                      </span>
                    </div>
                  ))}
                  {defenseStats.map((s) => (
                    <div
                      key={s.key}
                      data-testid={`graveyard-stat-${s.key}`}
                      onMouseEnter={(e) => showStatTip(s.key, s.value, e)}
                      onMouseMove={(e) => showStatTip(s.key, s.value, e)}
                      onMouseLeave={() => setStatTip(null)}
                      className="flex flex-col items-center justify-center border border-white/25 bg-black/35 py-1.5 cursor-help hover:border-white/80 hover:bg-white/10"
                    >
                      <span className="kf-pixel text-[15px] leading-none" style={{ color: s.color }}>
                        {s.label}
                      </span>
                      <span className="kf-tall mt-0.5 text-[32px] leading-none text-white kf-text-shadow">
                        {s.value}
                      </span>
                    </div>
                  ))}
                </div>

                <div className="grid grid-cols-6 gap-1.5">
                  {resistStats.map((r) => (
                    <div
                      key={r.key}
                      data-testid={`graveyard-resist-${r.key}`}
                      onMouseEnter={(e) => showResistTip(r.key, r.value, e)}
                      onMouseMove={(e) => showResistTip(r.key, r.value, e)}
                      onMouseLeave={() => setStatTip(null)}
                      className={`flex flex-col items-center justify-center border py-1.5 cursor-help hover:border-white/80 ${
                        r.active
                          ? 'border-white/40 bg-black/45'
                          : 'border-white/20 bg-black/30 opacity-90'
                      }`}
                    >
                      <span className="kf-pixel text-[15px] leading-none" style={{ color: r.color }}>
                        {r.label}
                      </span>
                      <span className="kf-tall mt-0.5 text-[26px] leading-none text-white">
                        {r.value}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              {/* Skills Breakdown */}
              <div
                data-testid="graveyard-skills-section"
                className="border border-white/20 bg-black/25 p-2.5 space-y-2.5"
              >
                <div className="kf-tall text-[22px] leading-none tracking-[0.08em] text-[#f4f7fa] border-b border-white/20 pb-1">
                  SKILLS
                </div>
                {skillLevels ? (
                  <div className="space-y-2">
                    {SKILL_CATEGORIES.map((category) => (
                      <div key={category.id}>
                        <div
                          className="kf-pixel text-[12px] leading-none tracking-[0.08em] uppercase mb-1"
                          style={{ color: category.color }}
                        >
                          {category.label}
                        </div>
                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-1">
                          {category.skills.map((skillId) => {
                            const spec = SKILL_SPECS[skillId];
                            const lvl = skillLevels[skillId] ?? 0;
                            const trained = lvl > 0;
                            return (
                              <div
                                key={skillId}
                                data-testid={`graveyard-skill-${skillId}`}
                                onMouseEnter={(e) => showSkillTip(skillId, e)}
                                onMouseMove={(e) => showSkillTip(skillId, e)}
                                onMouseLeave={() => setStatTip(null)}
                                className={`flex items-center justify-between gap-1.5 px-2 py-1 border cursor-help ${
                                  trained
                                    ? 'border-white/30 bg-black/40 text-[#f4f7fa] hover:border-white/75'
                                    : 'border-white/10 bg-black/20 text-[#64748b] hover:border-white/30'
                                }`}
                              >
                                <span className="kf-tall text-[19px] leading-none uppercase truncate">
                                  {spec.name}
                                </span>
                                <span
                                  className={`kf-tall text-[19px] leading-none tabular-nums shrink-0 ${
                                    trained ? 'text-[#86efac]' : 'text-[#64748b]'
                                  }`}
                                >
                                  {lvl.toFixed(1)}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="kf-pixel text-sm text-[#94a3b8]">
                    Skills were not recorded for this earlier run.
                  </div>
                )}
              </div>

              {!entry.stats && !entry.equipment && (
                <div className="border border-white/15 bg-black/25 px-3 py-2 kf-pixel text-sm text-[#94a3b8]">
                  Gear and stats were not recorded for this earlier run.
                </div>
              )}
            </div>
          </div>
        </div>
      </div>

      <ItemTooltip tooltip={itemTip} />
      <StatTooltip tooltip={statTip} />
    </div>
  );
};
