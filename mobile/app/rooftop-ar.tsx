// AR on a photo: the user adds a roof picture and the app places panels on it. No camera AR or ARCore needed.
import React, { useCallback } from 'react';
import { router } from 'expo-router';
import { SolvantaScreen } from '../src/components/SolvantaScreen';
import { Action, ScreenHeader } from '../src/components/TwinControls';
import { PhotoAutoAR } from '../src/components/PhotoAutoAR';

export default function RooftopARScreen() {
  const back = useCallback(() => { if (router.canGoBack()) router.back(); else router.replace('/rooftop'); }, []);
  return (
    <SolvantaScreen banner="AR ON A PHOTO - Visualization from one photo, not a survey">
      <ScreenHeader title="AR on a photo" subtitle="Panels placed on a picture of your roof" onBack={back} />
      <PhotoAutoAR />
      <Action title="Back to Rooftop" variant="secondary" onPress={back} />
    </SolvantaScreen>
  );
}
