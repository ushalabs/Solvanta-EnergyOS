// The saved 2D design drawn over a photo of the roof, opened from the Design view.
import React, { useCallback, useEffect, useState } from 'react';
import { router, useLocalSearchParams } from 'expo-router';
import { SolvantaScreen } from '../src/components/SolvantaScreen';
import { Action, Card, Message, ScreenHeader } from '../src/components/TwinControls';
import { PhotoARPreview } from '../src/components/PhotoARPreview';
import { api } from '../src/api/client';
import type { RoofRecord } from '../src/api/roof';
import { ARLayout, layoutToAR } from '../src/ar/roofToAr';

type RoofLoad = { status: 'loading' } | { status: 'unavailable'; message: string } | { status: 'ready'; layout: ARLayout };

export const NO_LAYOUT = 'No saved panel layout for this building. Draw the roof, calculate and save it in Design first.';

export async function loadLayout(buildingId?: string): Promise<RoofLoad> {
  if (!buildingId) return { status: 'unavailable', message: NO_LAYOUT };
  try {
    const roof = await api.get<RoofRecord>(`/buildings/${buildingId}/roof`);
    const layout = layoutToAR(roof.layout);
    return layout.panels.length ? { status: 'ready', layout } : { status: 'unavailable', message: NO_LAYOUT };
  } catch (e: any) {
    return { status: 'unavailable', message: e?.status === 404 ? NO_LAYOUT : e?.message ?? NO_LAYOUT };
  }
}

export default function DesignPhotoScreen() {
  const { buildingId } = useLocalSearchParams<{ buildingId?: string }>();
  const [roof, setRoof] = useState<RoofLoad>({ status: 'loading' });
  const back = useCallback(() => { if (router.canGoBack()) router.back(); else router.replace('/rooftop'); }, []);
  useEffect(() => {
    let active = true;
    loadLayout(buildingId).then(result => { if (active) setRoof(result); });
    return () => { active = false; };
  }, [buildingId]);
  return (
    <SolvantaScreen banner="DESIGN ON A PHOTO - Visualization only, not a measurement">
      <ScreenHeader title="Design on a photo" subtitle="Your saved panel layout over a picture of the roof" onBack={back} />
      {roof.status === 'ready' ? <PhotoARPreview layout={roof.layout} />
        : <Card>{roof.status === 'loading' ? <Message>Loading the saved panel layout.</Message> : <Message tone="warning">{roof.message}</Message>}</Card>}
      <Action title="Back to Design" variant="secondary" onPress={back} />
    </SolvantaScreen>
  );
}
