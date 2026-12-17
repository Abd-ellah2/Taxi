'use client';

import React, { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import type { GeoCoords } from '../types/booking';

interface InteractiveCorridorMapProps {
  pickupCoords: GeoCoords;
  dropoffCoords: GeoCoords;
  pickupLabel: string;
  dropoffLabel: string;
  driverCoords?: GeoCoords | null;
  requiresPermit?: boolean;
}

export default function InteractiveCorridorMap({
  pickupCoords,
  dropoffCoords,
  pickupLabel,
  dropoffLabel,
  driverCoords,
  requiresPermit = false,
}: InteractiveCorridorMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const layerGroupRef = useRef<L.LayerGroup | null>(null);

  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      zoomControl: false,
      attributionControl: false,
      scrollWheelZoom: false,
    }).setView([pickupCoords.lat, pickupCoords.lng], 10);

    L.tileLayer('https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png', {
      maxZoom: 18,
    }).addTo(map);

    const group = L.layerGroup().addTo(map);
    mapRef.current = map;
    layerGroupRef.current = group;

    return () => {
      map.remove();
      mapRef.current = null;
      layerGroupRef.current = null;
    };
  }, []);

  useEffect(() => {
    const map = mapRef.current;
    const group = layerGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const pickupIcon = L.divIcon({
      className: '',
      html: '<div style="width:14px;height:14px;border-radius:9999px;background:#146C53;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>',
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });

    const dropoffIcon = L.divIcon({
      className: '',
      html: '<div style="width:14px;height:14px;border-radius:9999px;background:#0F2936;border:2.5px solid #ffffff;box-shadow:0 2px 6px rgba(0,0,0,0.35);"></div>',
      iconSize: [14, 14],
      iconAnchor: [7, 7],
    });

    const pickupMarker = L.marker([pickupCoords.lat, pickupCoords.lng], {
      icon: pickupIcon,
    }).bindTooltip(pickupLabel, { direction: 'top' });

    const dropoffMarker = L.marker([dropoffCoords.lat, dropoffCoords.lng], {
      icon: dropoffIcon,
    }).bindTooltip(dropoffLabel, { direction: 'top' });

    group.addLayer(pickupMarker);
    group.addLayer(dropoffMarker);

    const pathPoints: L.LatLngExpression[] = [
      [pickupCoords.lat, pickupCoords.lng],
    ];

    if (driverCoords) {
      const driverIcon = L.divIcon({
        className: '',
        html: '<div style="width:20px;height:20px;border-radius:9999px;background:#C5A059;border:2.5px solid #0F2936;display:flex;align-items:center;justify-content:center;font-size:10px;color:#0F2936;font-weight:bold;box-shadow:0 2px 8px rgba(0,0,0,0.4);">🚘</div>',
        iconSize: [20, 20],
        iconAnchor: [10, 10],
      });
      const driverMarker = L.marker([driverCoords.lat, driverCoords.lng], {
        icon: driverIcon,
      }).bindTooltip('Live Chauffeur GPS', { direction: 'top' });
      group.addLayer(driverMarker);
      pathPoints.push([driverCoords.lat, driverCoords.lng]);
    }

    pathPoints.push([dropoffCoords.lat, dropoffCoords.lng]);

    const routeLine = L.polyline(pathPoints, {
      color: '#0F2936',
      weight: 3,
      opacity: 0.85,
      dashArray: requiresPermit ? '6 6' : undefined,
    });
    group.addLayer(routeLine);

    const bounds = L.latLngBounds(pathPoints);
    map.fitBounds(bounds, { padding: [36, 36], maxZoom: 14 });
  }, [pickupCoords, dropoffCoords, driverCoords, pickupLabel, dropoffLabel, requiresPermit]);

  return <div ref={containerRef} className="h-full w-full" />;
}
