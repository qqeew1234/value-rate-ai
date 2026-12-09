import hubsJson from '../../data/hubs.json';
import modelsJson from '../../data/models.json';
import briefingsJson from '../../data/briefings.json';
import {
  BriefingsDatasetSchema,
  HubsDatasetSchema,
  ModelsDatasetSchema,
  type Briefing,
  type Hub,
  type Model,
} from '../../shared/schema';

export function getVerifiedHubs(): Hub[] {
  return HubsDatasetSchema.parse(hubsJson);
}

export function getVerifiedModels(): Model[] {
  return ModelsDatasetSchema.parse(modelsJson);
}

export function getVerifiedBriefings(): Briefing[] {
  return BriefingsDatasetSchema.parse(briefingsJson).sort((a, b) =>
    b.detectedAt.localeCompare(a.detectedAt)
  );
}

export function getHubKpis(hubs: Hub[]) {
  const activeHubs = hubs.filter((h) => h.status === 'active');
  const zeroMarkupCount = activeHubs.filter((h) => h.attributes.zeroMarkup).length;
  const unlockCount = activeHubs.filter((h) => h.hasUnlockBenefit).length;
  const latestVerifiedAt = hubs
    .map((h) => h.lastVerifiedAt)
    .sort()
    .at(-1) ?? new Date().toISOString();

  return {
    activeCount: activeHubs.length,
    totalCount: hubs.length,
    cautionOrRetiredCount: hubs.length - activeHubs.length,
    zeroMarkupCount,
    unlockCount,
    latestVerifiedAt,
  };
}
