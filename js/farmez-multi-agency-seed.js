/**
 * Demo agencies for the multi-request matching scenario.
 * Merged into the client catalog only when fewer than 8 agencies are loaded,
 * so a local dashboard can still show harvesting-only, planting-only, and both.
 *
 * Scenario the crews are built for:
 *   Farm Request 1 — 10 Harvesting workers
 *   Farm Request 2 — 5 Planting workers
 */
(function (global) {
  'use strict';

  function crew(prefix, harvesting, planting, rate) {
    const rows = [];
    let i;
    for (i = 0; i < harvesting; i += 1) {
      rows.push({
        id: prefix + '-h' + (i + 1),
        fullName: 'Harvester ' + (i + 1),
        skills: ['Harvesting'],
        experience: 3 + (i % 6),
        status: 'Available',
        dailyRate: rate,
        location: 'Bacolod City, Negros Occidental',
      });
    }
    for (i = 0; i < planting; i += 1) {
      rows.push({
        id: prefix + '-p' + (i + 1),
        fullName: 'Planter ' + (i + 1),
        skills: ['Planting'],
        experience: 2 + (i % 5),
        status: 'Available',
        dailyRate: rate,
        location: 'Bacolod City, Negros Occidental',
      });
    }
    return rows;
  }

  function agency(spec) {
    const people = crew(spec.id, spec.harvesting, spec.planting, spec.rate);
    return {
      id: spec.id,
      name: spec.name,
      description: spec.note,
      serviceArea: spec.area,
      serviceAreas: [spec.area],
      jobTypes: spec.types.slice(),
      hourlyRate: spec.rate,
      rateMin: spec.rate,
      rateMax: spec.rate,
      availableWorkers: people.length,
      crew: people,
      clientRatings: [{ score: spec.rating, jobId: spec.id + '-rating', comment: '' }],
      rating: spec.rating,
      verified: true,
      is_verified: 1,
      status: 'approved',
      latitude: spec.lat,
      longitude: spec.lng,
      demoMatch: true,
    };
  }

  const AGENCIES = [
    agency({ id: 'demo-ag-1', name: 'Verde Crew Cooperative', harvesting: 12, planting: 8, rate: 480, rating: 4.8, types: ['Harvesting', 'Planting'], area: 'Bacolod City, Negros Occidental', lat: 10.6765, lng: 122.9509, note: 'Handles harvesting and planting with a full crew.' }),
    agency({ id: 'demo-ag-2', name: 'CaneLink Farm Hands', harvesting: 10, planting: 5, rate: 450, rating: 4.2, types: ['Harvesting', 'Planting'], area: 'Talisay City, Negros Occidental', lat: 10.7373, lng: 122.9668, note: 'Covers both requests at the lower daily rate.' }),
    agency({ id: 'demo-ag-3', name: 'StarHarvest Partners', harvesting: 15, planting: 6, rate: 500, rating: 4.9, types: ['Harvesting', 'Planting'], area: 'Bacolod City, Negros Occidental', lat: 10.6840, lng: 122.9563, note: 'Highest rated crew that can fill both requests.' }),
    agency({ id: 'demo-ag-4', name: 'PlainField Labor', harvesting: 11, planting: 7, rate: 460, rating: 3.5, types: ['Harvesting', 'Planting'], area: 'Silay City, Negros Occidental', lat: 10.7960, lng: 122.9736, note: 'Both worker types, lower client rating.' }),
    agency({ id: 'demo-ag-5', name: 'TwinAcre Workforce', harvesting: 10, planting: 5, rate: 470, rating: 4.0, types: ['Harvesting', 'Planting'], area: 'Bago City, Negros Occidental', lat: 10.5380, lng: 122.8380, note: 'Exact headcount for both requests.' }),
    agency({ id: 'demo-ag-6', name: 'HarvestOnly Gang', harvesting: 20, planting: 0, rate: 450, rating: 4.7, types: ['Harvesting'], area: 'Bacolod City, Negros Occidental', lat: 10.6670, lng: 122.9450, note: 'Harvesting only.' }),
    agency({ id: 'demo-ag-7', name: 'Seedline Planters', harvesting: 0, planting: 12, rate: 455, rating: 4.6, types: ['Planting'], area: 'Murcia, Negros Occidental', lat: 10.6058, lng: 123.0415, note: 'Planting only.' }),
    agency({ id: 'demo-ag-8', name: 'ShortBench Agri', harvesting: 4, planting: 2, rate: 490, rating: 5.0, types: ['Harvesting', 'Planting'], area: 'Bacolod City, Negros Occidental', lat: 10.6900, lng: 122.9600, note: 'Handles both types but cannot fill 10 harvesters and 5 planters.' }),
  ];

  function mergeIfSparse(catalog, minimum) {
    const min = minimum == null ? 8 : minimum;
    const current = Array.isArray(catalog) ? catalog.slice() : [];
    if (current.length >= min) return current;
    const have = new Set(current.map((item) => String(item && (item.id || item.agency_id) || '')));
    AGENCIES.forEach((item) => {
      if (!have.has(item.id)) current.push(item);
    });
    return current;
  }

  global.FarmEZMultiAgencySeed = {
    AGENCIES,
    mergeIfSparse,
  };
})(typeof window !== 'undefined' ? window : globalThis);
