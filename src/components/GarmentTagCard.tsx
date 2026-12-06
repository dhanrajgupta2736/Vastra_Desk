import React from 'react';
import type { LabelCalibration, ShopSettings } from '../types';
import {
  formatStickerMrpLine,
  formatStickerTitleLine,
  getResolvedLabelCalibration,
  renderCode128SvgDataUri,
  type ExpandableTag,
} from '../lib/printLayouts';

interface GarmentTagCardProps {
  tag: ExpandableTag;
  settings: ShopSettings;
  calibration?: LabelCalibration;
  size?: 'compact' | 'large';
}

/**
 * Renders the 2" x 1.5" (50mm x 38mm) VASTRADESK APPAREL garment sticker design:
 * - Bold Serif ALL-CAPS shop header spanning full width
 * - Bold Serif ALL-CAPS Item Name + (Size)
 * - Heavy Bold Underlined MRP :- ₹xxxx
 * - Code 128 barcode with item code printed cleanly underneath
 * - 3 Bold Underlined exchange/refund policy lines filling sticker width
 */
export const GarmentTagCard: React.FC<GarmentTagCardProps> = ({
  tag,
  settings,
  calibration,
  size = 'compact',
}) => {
  const cal = getResolvedLabelCalibration(settings, calibration);
  const barcodeUri = React.useMemo(
    () =>
      renderCode128SvgDataUri(tag.barcode, {
        displayValue: false,
        height: 36,
        width: 1.9,
      }),
    [tag.barcode]
  );

  const titleLine = formatStickerTitleLine(tag, cal.showSize);
  const mrpLine = formatStickerMrpLine(tag, cal.showMrp);
  const policyLines = cal.showPolicyLines
    ? [cal.policyLine1, cal.policyLine2, cal.policyLine3].filter((l) => Boolean(l && l.trim()))
    : [];

  const isLarge = size === 'large';

  return (
    <div
      data-testid={isLarge ? 'garment-tag-large-preview' : 'garment-tag-card'}
      className="bg-white border border-slate-300 shadow-xs aspect-[50/38] w-full flex flex-col justify-between items-center text-center text-black overflow-hidden select-none"
      style={{
        padding: isLarge ? '10px 8px 9px' : '5px 3px 4px',
      }}
    >
      {/* Line 1: Shop Name in Bold Serif */}
      {cal.showShopName && (
        <div
          className="w-full font-bold uppercase tracking-tight leading-none whitespace-nowrap overflow-hidden"
          style={{
            fontFamily: "'Times New Roman', Georgia, Cambria, serif",
            fontSize: isLarge ? '24px' : '12px',
          }}
        >
          {settings.shopName.toUpperCase()}
        </div>
      )}

      {/* Line 2: Item Name + (Size) in Bold Serif */}
      <div
        className="w-full font-bold uppercase leading-none whitespace-nowrap overflow-hidden text-ellipsis"
        style={{
          fontFamily: "'Times New Roman', Georgia, Cambria, serif",
          fontSize: isLarge ? '19px' : '9.5px',
        }}
      >
        {titleLine}
      </div>

      {/* Line 3: Underlined Heavy Bold MRP */}
      <div className="w-full leading-none">
        <span
          className="inline-block font-black tracking-tight"
          style={{
            fontFamily: "'Arial Black', 'Segoe UI', Arial, sans-serif",
            fontSize: isLarge ? '21px' : '10.5px',
            borderBottom: isLarge ? '2.5px solid #000' : '1.4px solid #000',
            paddingBottom: isLarge ? '1px' : '0.5px',
          }}
        >
          {mrpLine}
        </span>
      </div>

      {/* Line 4: Code 128 Barcode + Unique Code Printed Below */}
      <div className="w-full flex flex-col justify-center items-center py-0.5">
        <img
          src={barcodeUri}
          alt={`Barcode ${tag.barcode}`}
          className="block object-fill"
          style={{
            width: '68%',
            height: isLarge ? '36px' : '18px',
          }}
        />
        <div
          className="font-mono font-bold tracking-wider leading-none text-black"
          style={{
            fontSize: isLarge ? '12.5px' : '6.5px',
            marginTop: isLarge ? '2px' : '1px',
          }}
        >
          {tag.barcode}
        </div>
      </div>

      {/* Lines 5-7: Three Bold Underlined Exchange/Refund Policy Lines */}
      {policyLines.length > 0 && (
        <div className="w-full flex flex-col items-center" style={{ gap: isLarge ? '3px' : '1.5px' }}>
          {policyLines.map((line, idx) => (
            <div
              key={idx}
              className="w-full font-black uppercase leading-none whitespace-nowrap overflow-hidden"
              style={{
                fontFamily: "'Bookman Old Style', Georgia, 'Times New Roman', serif",
                fontSize: isLarge ? '14px' : '7px',
                letterSpacing: '-0.35px',
              }}
            >
              <span
                className="inline-block"
                style={{
                  borderBottom: isLarge ? '2px solid #000' : '1px solid #000',
                  paddingBottom: isLarge ? '1px' : '0.4px',
                }}
              >
                {line}
              </span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
