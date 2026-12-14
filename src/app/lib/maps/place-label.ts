// Place labels as the raid-plan tools return them: "Dorms (area, 0 m)", "Crossroads (pmc extract)".
// Plain code, no imports: the Knight runtime and the place resolver both use it.

/** A trailing "(kind, 12 m)" or "(kind, 12 m, Level 2)": the nearest-place label read_raid_plan gives. */
const DISTANCE_NOTE = /\s*\([^()]*\b\d+(?:\.\d+)?\s*m\b[^()]*\)\s*$/i;
/** A trailing "(pmc extract)" or "(area)": the resolvedPlaces label create_raid_plan gives. */
const KIND_NOTE = /\s*\((?:[a-z]+ )?(?:extract|transit|area|switch|hazard|stationary weapon|lock|landmark|spawn)\)\s*$/i;

/** The place name in a returned label, so it round-trips into the next call: "Dorms (area, 0 m)" -> "Dorms". */
export function stripPlaceAnnotation(label: string): string {
  const stripped = label.replace(DISTANCE_NOTE, "").replace(KIND_NOTE, "").trim();
  return stripped || label.trim();
}
