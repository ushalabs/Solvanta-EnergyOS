import type { ARLayout } from './roofToAr';

/** onPhoto switches to drawing the layout over a photo instead of live AR. */
export type RoofARViewProps = { layout: ARLayout; onBack: () => void; onPhoto?: () => void };
