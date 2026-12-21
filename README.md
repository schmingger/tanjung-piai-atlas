# Tanjung Piai Atlas

Interactive 2020–2025 research pilot for mangrove cover change and apparent waterline movement at Tanjung Piai, Johor, Malaysia.

One perspective map provides Mangrove change, Waterline movement, and Combined modes. It includes 265 usable transects and 107 coverage gaps, dated waterlines, mangrove change, candidate exposed flats, and June 2025 Sentinel-2 imagery. Transects can be selected to inspect measurements and quality flags.

## Run locally

Run `python -m http.server 8765 --bind 127.0.0.1` from this folder, then open http://127.0.0.1:8765. GitHub Pages serves the same static files from the main branch root.

## Research status

Classification and change layers are provisional and await independent validation. Candidate flats cover valid 2025 pixels, while comparison summaries use the shared valid mask. Waterlines date from 21 March 2020 and 22 August 2025. Expanded NSM and EPR were calculated from unique waterline intersections and elapsed years. The estimated 2025 tide was approximately 19 cm lower. Distances remain uncorrected for the horizontal tidal effect. Mangrove belt-width measurements remain pending.

The imagery and overlays are display copies reprojected from aligned 10 m UTM 48N rasters. Individual tree heights are unavailable. External Mapterhorn elevation is used when available, with a perspective-only fallback. These data support exploration of spatial association.

## Attribution

Contains modified Copernicus Sentinel data (2025). MapLibre GL JS 5.15.0 is included under the BSD-3-Clause terms in LICENSE.txt, which apply to that bundled library. Terrain attribution: https://mapterhorn.com/attribution. No additional reuse license is granted for the original research or application by this repository.
