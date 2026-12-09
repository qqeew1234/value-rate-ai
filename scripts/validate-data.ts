import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  BriefingsDatasetSchema,
  HubsDatasetSchema,
  ModelsDatasetSchema,
} from '../shared/schema';

export function loadAndValidateDatasets(rootDir = process.cwd()) {
  const hubsRaw = JSON.parse(
    readFileSync(resolve(rootDir, 'data/hubs.json'), 'utf-8')
  );
  const modelsRaw = JSON.parse(
    readFileSync(resolve(rootDir, 'data/models.json'), 'utf-8')
  );
  const briefingsRaw = JSON.parse(
    readFileSync(resolve(rootDir, 'data/briefings.json'), 'utf-8')
  );

  const hubs = HubsDatasetSchema.parse(hubsRaw);
  const models = ModelsDatasetSchema.parse(modelsRaw);
  const briefings = BriefingsDatasetSchema.parse(briefingsRaw);

  // 교차 참조 무결성 검증: 모델의 hubPricing.hubId와 브리핑의 relatedHubIds/relatedModelIds 확인
  const hubIds = new Set(hubs.map((h) => h.id));
  const modelIds = new Set(models.map((m) => m.id));

  if (hubIds.size !== hubs.length) {
    throw new Error('data/hubs.json 내 중복된 hub id가 존재합니다.');
  }
  if (modelIds.size !== models.length) {
    throw new Error('data/models.json 내 중복된 model id가 존재합니다.');
  }

  for (const model of models) {
    for (const route of model.hubPricing) {
      if (!hubIds.has(route.hubId)) {
        throw new Error(
          `모델 "${model.id}"의 hubPricing에 존재하지 않는 hubId "${route.hubId}"가 참조되었습니다.`
        );
      }
    }
  }

  for (const brief of briefings) {
    for (const hId of brief.relatedHubIds) {
      if (!hubIds.has(hId)) {
        throw new Error(
          `브리핑 "${brief.id}"에 존재하지 않는 hubId "${hId}"가 참조되었습니다.`
        );
      }
    }
    for (const mId of brief.relatedModelIds) {
      if (!modelIds.has(mId)) {
        throw new Error(
          `브리핑 "${brief.id}"에 존재하지 않는 modelId "${mId}"가 참조되었습니다.`
        );
      }
    }
  }

  return { hubs, models, briefings };
}

if (import.meta.url.endsWith('validate-data.ts') || process.argv[1]?.endsWith('validate-data.ts')) {
  const { hubs, models, briefings } = loadAndValidateDatasets();
  console.log(
    `[OK] Zod 1차 공식 출처 스키마 & 참조 무결성 검증 통과: Hubs=${hubs.length}, Models=${models.length}, Briefings=${briefings.length}`
  );
}
