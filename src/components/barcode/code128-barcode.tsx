"use client";

import React, { useEffect, useRef } from "react";
import JsBarcode from "jsbarcode";

interface Code128BarcodeProps {
  value: string;
  width?: number;
  height?: number;
  fontSize?: number;
  displayValue?: boolean;
  className?: string;
}

export function Code128Barcode({
  value,
  width = 1.6,
  height = 44,
  fontSize = 11,
  displayValue = true,
  className,
}: Code128BarcodeProps) {
  const svgRef = useRef<SVGSVGElement | null>(null);

  useEffect(() => {
    if (!svgRef.current || !value) return;
    try {
      JsBarcode(svgRef.current, value, {
        format: "CODE128",
        width,
        height,
        displayValue,
        font: "monospace",
        fontSize,
        margin: 4,
        background: "#FFFFFF",
        lineColor: "#000000",
      });
    } catch {
      // Invalid barcode characters handled gracefully
    }
  }, [value, width, height, fontSize, displayValue]);

  return <svg ref={svgRef} className={className} aria-label={`Barcode ${value}`} />;
}

