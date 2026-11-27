// ============================================================================
// Prisma Seed: Red Sea Riviera & Upper Egypt Tourism Corridor
// Geofence Polygons (WGS84), Dual-Currency Tariffs (USD/EUR), Hotels & Shuttles
// ============================================================================

import { PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();

async function seedGeofenceZone(params: {
  code: string;
  name: string;
  corridor: string;
  category: string;
  iataCode: string | null;
  requiresPermit: boolean;
  priority: number;
  wktMultiPolygon: string;
  centroidLng: number;
  centroidLat: number;
}): Promise<string> {
  const rows = await prisma.$queryRaw<Array<{ id: string }>>`
    INSERT INTO geofence_zones (
      id, code, name, corridor, category, iata_code,
      boundary, centroid, priority, requires_permit, is_active, created_at, updated_at
    ) VALUES (
      gen_random_uuid(),
      ${params.code},
      ${params.name},
      ${params.corridor}::"TourismCorridor",
      ${params.category}::"GeofenceCategory",
      ${params.iataCode},
      ST_GeomFromText(${params.wktMultiPolygon}, 4326),
      ST_SetSRID(ST_MakePoint(${params.centroidLng}, ${params.centroidLat}), 4326),
      ${params.priority},
      ${params.requiresPermit},
      true,
      NOW(),
      NOW()
    )
    ON CONFLICT (code) DO UPDATE SET
      name = EXCLUDED.name,
      boundary = EXCLUDED.boundary,
      centroid = EXCLUDED.centroid,
      priority = EXCLUDED.priority,
      updated_at = NOW()
    RETURNING id::text;
  `;
  return rows[0].id;
}

async function main() {
  // 1. Exchange Rates (USD <-> EUR Only, 1.50% spread buffer)
  await prisma.exchangeRateConfig.upsert({
    where: { baseCurrency_quoteCurrency: { baseCurrency: 'USD', quoteCurrency: 'EUR' } },
    update: {},
    create: {
      baseCurrency: 'USD',
      quoteCurrency: 'EUR',
      midMarketRate: 0.92,
      spreadBufferBps: 150,
      effectiveRate: 0.9338,
      providerSource: 'ECB_OPENEXCHANGE',
      autoSyncEnabled: true,
      isActive: true,
    },
  });

  await prisma.exchangeRateConfig.upsert({
    where: { baseCurrency_quoteCurrency: { baseCurrency: 'EUR', quoteCurrency: 'USD' } },
    update: {},
    create: {
      baseCurrency: 'EUR',
      quoteCurrency: 'USD',
      midMarketRate: 1.086957,
      spreadBufferBps: 150,
      effectiveRate: 1.103261,
      providerSource: 'ECB_OPENEXCHANGE',
      autoSyncEnabled: true,
      isActive: true,
    },
  });

  // 2. Red Sea & Upper Egypt Geofence Zones
  const hrgId = await seedGeofenceZone({
    code: 'HRG_APT',
    name: 'Hurghada International Airport (HRG)',
    corridor: 'HURGHADA',
    category: 'AIRPORT',
    iataCode: 'HRG',
    requiresPermit: false,
    priority: 200,
    centroidLng: 33.7994,
    centroidLat: 27.1783,
    wktMultiPolygon:
      'MULTIPOLYGON(((33.775 27.155, 33.825 27.155, 33.825 27.205, 33.775 27.205, 33.775 27.155)))',
  });

  const gounaId = await seedGeofenceZone({
    code: 'EL_GOUNA',
    name: 'El Gouna Lagoon & Marina Resorts',
    corridor: 'EL_GOUNA',
    category: 'RESORT_CLUSTER',
    iataCode: null,
    requiresPermit: false,
    priority: 120,
    centroidLng: 33.6716,
    centroidLat: 27.3941,
    wktMultiPolygon:
      'MULTIPOLYGON(((33.620 27.340, 33.710 27.340, 33.710 27.435, 33.620 27.435, 33.620 27.340)))',
  });

  const sahlId = await seedGeofenceZone({
    code: 'SAHL_HASHEESH',
    name: 'Sahl Hasheesh Bay Resort Zone',
    corridor: 'SAHL_HASHEESH',
    category: 'RESORT_CLUSTER',
    iataCode: null,
    requiresPermit: false,
    priority: 120,
    centroidLng: 33.8902,
    centroidLat: 27.0411,
    wktMultiPolygon:
      'MULTIPOLYGON(((33.855 27.005, 33.925 27.005, 33.925 27.075, 33.855 27.075, 33.855 27.005)))',
  });

  const rmfId = await seedGeofenceZone({
    code: 'RMF_APT',
    name: 'Marsa Alam International Airport (RMF)',
    corridor: 'MARSA_ALAM',
    category: 'AIRPORT',
    iataCode: 'RMF',
    requiresPermit: false,
    priority: 200,
    centroidLng: 34.5837,
    centroidLat: 25.5571,
    wktMultiPolygon:
      'MULTIPOLYGON(((34.550 25.525, 34.615 25.525, 34.615 25.585, 34.550 25.585, 34.550 25.525)))',
  });

  const luxorId = await seedGeofenceZone({
    code: 'LXR_EAST',
    name: 'Luxor East Bank & Karnak Heritage Zone',
    corridor: 'LUXOR',
    category: 'HERITAGE_SITE',
    iataCode: 'LXR',
    requiresPermit: true,
    priority: 150,
    centroidLng: 32.6396,
    centroidLat: 25.6872,
    wktMultiPolygon:
      'MULTIPOLYGON(((32.590 25.650, 32.710 25.650, 32.710 25.745, 32.590 25.745, 32.590 25.650)))',
  });

  await seedGeofenceZone({
    code: 'ABU_SIMBEL',
    name: 'Abu Simbel Temple Precinct',
    corridor: 'ABU_SIMBEL',
    category: 'HERITAGE_SITE',
    iataCode: null,
    requiresPermit: true,
    priority: 180,
    centroidLng: 31.6258,
    centroidLat: 22.3372,
    wktMultiPolygon:
      'MULTIPOLYGON(((31.590 22.310, 31.660 22.310, 31.660 22.370, 31.590 22.370, 31.590 22.310)))',
  });

  // 3. Fixed-Rate Zone Pricing Matrix (Mode A + Mode B bounds)
  const matrixSeeds = [
    {
      originZoneId: hrgId,
      destinationZoneId: sahlId,
      vehicleClass: 'COMFORT_SEDAN' as const,
      fixedPriceUsdCents: 3200,
      fixedPriceEurCents: 3000,
      estimatedDistanceKm: 28,
      estimatedDurationMin: 32,
      requiresPermit: false,
    },
    {
      originZoneId: hrgId,
      destinationZoneId: sahlId,
      vehicleClass: 'VIP_LUXURY' as const,
      fixedPriceUsdCents: 6500,
      fixedPriceEurCents: 6000,
      estimatedDistanceKm: 28,
      estimatedDurationMin: 32,
      requiresPermit: false,
    },
    {
      originZoneId: hrgId,
      destinationZoneId: gounaId,
      vehicleClass: 'COMFORT_SEDAN' as const,
      fixedPriceUsdCents: 4000,
      fixedPriceEurCents: 3700,
      estimatedDistanceKm: 41,
      estimatedDurationMin: 40,
      requiresPermit: false,
    },
    {
      originZoneId: sahlId,
      destinationZoneId: luxorId,
      vehicleClass: 'VIP_LUXURY' as const,
      fixedPriceUsdCents: 31000,
      fixedPriceEurCents: 28500,
      estimatedDistanceKm: 305,
      estimatedDurationMin: 240,
      minBidUsdCents: 25500,
      maxBidUsdCents: 38000,
      minBidEurCents: 23500,
      maxBidEurCents: 35000,
      requiresPermit: true,
    },
    {
      originZoneId: rmfId,
      destinationZoneId: luxorId,
      vehicleClass: 'FAMILY_VAN' as const,
      fixedPriceUsdCents: 26000,
      fixedPriceEurCents: 24000,
      estimatedDistanceKm: 335,
      estimatedDurationMin: 265,
      minBidUsdCents: 21500,
      maxBidUsdCents: 32000,
      minBidEurCents: 19800,
      maxBidEurCents: 29500,
      requiresPermit: true,
    },
  ];

  for (const row of matrixSeeds) {
    await prisma.zonePricingMatrix.upsert({
      where: {
        originZoneId_destinationZoneId_vehicleClass: {
          originZoneId: row.originZoneId,
          destinationZoneId: row.destinationZoneId,
          vehicleClass: row.vehicleClass,
        },
      },
      update: row,
      create: row,
    });
  }

  // 4. Add-ons Catalog
  const addons = [
    {
      code: 'BABY_SEAT',
      name: 'ISOFIX Child / Baby Seat',
      description: 'Certified EU safety seat',
      category: 'CHILD_SAFETY' as const,
      priceUsdCents: 1000,
      priceEurCents: 900,
    },
    {
      code: 'DIVING_GEAR_RACK',
      name: 'Diving / Kitesurf Gear Rack',
      description: 'Waterproof carrier for tanks & board bags',
      category: 'SPORTS_EQUIPMENT' as const,
      priceUsdCents: 1500,
      priceEurCents: 1400,
    },
    {
      code: 'MEET_AND_GREET',
      name: 'VIP Airport Meet & Greet',
      description: 'Personalized signage inside arrivals hall',
      category: 'VIP_HOSPITALITY' as const,
      priceUsdCents: 1200,
      priceEurCents: 1100,
    },
    {
      code: 'WIFI_HOTSPOT',
      name: 'In-Car 4G Wi-Fi & Chilled Water',
      description: 'Unlimited tourist hotspot & mineral water',
      category: 'CONNECTIVITY' as const,
      priceUsdCents: 800,
      priceEurCents: 700,
    },
  ];

  for (const addon of addons) {
    await prisma.rideAddon.upsert({
      where: { code: addon.code },
      update: addon,
      create: addon,
    });
  }

  // 5. Partner Luxury Hotel (Oberoi Sahl Hasheesh)
  await prisma.$executeRaw`
    INSERT INTO hotels (
      id, code, name, brand_group, corridor, star_rating, address,
      qr_access_token, location, gate_pickup_point, geofence_zone_id,
      billing_currency, commission_rate_bps, allow_room_folio_charge,
      max_room_folio_ride_cents, finance_contact_email, security_hotline,
      is_active, created_at, updated_at
    ) VALUES (
      gen_random_uuid(),
      'OBEROI_SAHL',
      'The Oberoi Beach Resort, Sahl Hasheesh',
      'Oberoi Hotels & Resorts',
      'SAHL_HASHEESH'::"TourismCorridor",
      5,
      'Sahl Hasheesh Bay, Red Sea Governorate, Egypt',
      'OBEROI_SAHL_01',
      ST_SetSRID(ST_MakePoint(33.8902, 27.0411), 4326),
      ST_SetSRID(ST_MakePoint(33.8889, 27.0406), 4326),
      ${sahlId}::uuid,
      'EUR'::"Currency",
      1200,
      true,
      150000,
      'finance.sahl@oberoi.example.com',
      '+20-65-555-0199',
      true,
      NOW(),
      NOW()
    )
    ON CONFLICT (code) DO NOTHING;
  `;

  // 6. Demo Concierge Staff (OTP login: concierge@oberoi.example.com)
  const oberoiHotel = await prisma.hotel.findUniqueOrThrow({
    where: { code: 'OBEROI_SAHL' },
    select: { id: true },
  });

  const staffUser = await prisma.user.upsert({
    where: { email: 'concierge@oberoi.example.com' },
    update: { boundHotelId: oberoiHotel.id, isVerified: true },
    create: {
      role: 'HOTEL_CONCIERGE',
      fullName: 'Nadia El-Sharif (Head Concierge)',
      email: 'concierge@oberoi.example.com',
      authMethod: 'EMAIL_OTP',
      preferredCurrency: 'EUR',
      preferredLanguage: 'EN',
      boundHotelId: oberoiHotel.id,
      isVerified: true,
    },
  });

  await prisma.hotelStaff.upsert({
    where: { userId: staffUser.id },
    update: { canDispatch: true, canViewFolio: true, isActive: true },
    create: {
      hotelId: oberoiHotel.id,
      userId: staffUser.id,
      staffRole: 'CONCIERGE',
      employeeCode: 'OBR-CONC-01',
      canDispatch: true,
      canViewFolio: true,
      isActive: true,
    },
  });

  // 6b. Platform Admin Operations User (OTP login: admin@redseamobility.example.com)
  await prisma.user.upsert({
    where: { email: 'admin@redseamobility.example.com' },
    update: { role: 'PLATFORM_ADMIN', isVerified: true },
    create: {
      role: 'PLATFORM_ADMIN',
      fullName: 'Red Sea Platform Operations Desk',
      email: 'admin@redseamobility.example.com',
      authMethod: 'EMAIL_OTP',
      preferredCurrency: 'USD',
      preferredLanguage: 'EN',
      isVerified: true,
    },
  });

  // 7. Verified Police-Cleared Chauffeur & Vehicles (OTP login: driver@redseamobility.example.com)
  const driverUser = await prisma.user.upsert({
    where: { email: 'driver@redseamobility.example.com' },
    update: { isVerified: true },
    create: {
      role: 'DRIVER',
      fullName: 'Karim El-Masry',
      email: 'driver@redseamobility.example.com',
      authMethod: 'EMAIL_OTP',
      preferredCurrency: 'EUR',
      preferredLanguage: 'AR',
      isVerified: true,
    },
  });

  const driver = await prisma.driver.upsert({
    where: { userId: driverUser.id },
    update: {
      verificationStatus: 'TOURISM_POLICE_CLEARED',
      isOnline: true,
      isAvailableForBidding: true,
    },
    create: {
      userId: driverUser.id,
      nationalIdHash: 'sha256_demo_karim_2900101',
      tourismLicenseNumber: 'ETGA-RS-44021',
      licenseExpiresAt: new Date(Date.now() + 365 * 86400_000),
      verificationStatus: 'TOURISM_POLICE_CLEARED',
      spokenLanguages: ['EN', 'DE', 'AR'],
      homeCorridor: 'SAHL_HASHEESH',
      isOnline: true,
      isAvailableForBidding: true,
      ratingAvg: 4.96,
      totalTrips: 412,
      walletUsdCents: 18500,
      walletEurCents: 14200,
    },
  });

  await prisma.$executeRaw`
    UPDATE drivers
    SET current_location = ST_SetSRID(ST_MakePoint(33.8895, 27.0415), 4326),
        location_updated_at = NOW()
    WHERE id = ${driver.id}::uuid;
  `;

  await prisma.vehicle.upsert({
    where: { plateNumber: 'TR-8492' },
    update: { isActive: true },
    create: {
      driverId: driver.id,
      vehicleClass: 'VIP_LUXURY',
      make: 'Mercedes-Benz',
      model: 'E200 AMG Line',
      year: 2025,
      color: 'Obsidian Black',
      plateNumber: 'TR-8492',
      tourismPlateCode: 'RED-SEA-VIP-8492',
      passengerCapacity: 3,
      luggageCapacity: 4,
      photoUrls: [
        'https://images.unsplash.com/photo-1617531653332-bd46c24f2068?auto=format&fit=crop&w=480&q=80',
      ],
      insuranceExpiresAt: new Date(Date.now() + 365 * 86400_000),
      isActive: true,
    },
  });

  const sprinterVehicle = await prisma.vehicle.upsert({
    where: { plateNumber: 'TR-9014' },
    update: { isActive: true },
    create: {
      driverId: driver.id,
      vehicleClass: 'FAMILY_VAN',
      make: 'Mercedes-Benz',
      model: 'Sprinter Dive VIP',
      year: 2024,
      color: 'Warm Sand',
      plateNumber: 'TR-9014',
      tourismPlateCode: 'RED-SEA-VAN-9014',
      passengerCapacity: 14,
      luggageCapacity: 16,
      hasDivingRack: true,
      photoUrls: [],
      insuranceExpiresAt: new Date(Date.now() + 365 * 86400_000),
      isActive: true,
    },
  });

  // 8. Upcoming Mode C Shared Resort Shuttles (idempotent check)
  const existingShuttles = await prisma.shuttleSchedule.count({
    where: { departureAt: { gte: new Date() } },
  });

  if (existingShuttles === 0) {
    const tomorrowMorning = new Date(Date.now() + 24 * 3600_000);
    tomorrowMorning.setUTCHours(7, 30, 0, 0);

    const tomorrowEvening = new Date(Date.now() + 24 * 3600_000);
    tomorrowEvening.setUTCHours(15, 0, 0, 0);

    await prisma.shuttleSchedule.createMany({
      data: [
        {
          routeName: 'Sahl Hasheesh → Hurghada Airport (HRG)',
          originHotelId: oberoiHotel.id,
          originCorridor: 'SAHL_HASHEESH',
          destinationCorridor: 'HURGHADA',
          vehicleId: sprinterVehicle.id,
          departureAt: tomorrowMorning,
          totalSeats: 14,
          availableSeats: 10,
          seatPriceUsdCents: 1400,
          seatPriceEurCents: 1300,
          isActive: true,
        },
        {
          routeName: 'El Gouna ↔ Hurghada Marina Loop',
          originHotelId: oberoiHotel.id,
          originCorridor: 'EL_GOUNA',
          destinationCorridor: 'HURGHADA',
          vehicleId: sprinterVehicle.id,
          departureAt: tomorrowEvening,
          totalSeats: 14,
          availableSeats: 12,
          seatPriceUsdCents: 1200,
          seatPriceEurCents: 1100,
          isActive: true,
        },
      ],
    });
  }

  console.log('Seeded Red Sea & Upper Egypt Corridor successfully.');
}

main()
  .catch((err) => {
    console.error(err);
    process.exit(1);
  })
  .finally(() => prisma.$disconnect());
