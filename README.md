# USTH Hoa Lac Campus 3D

An interactive 3D model of the USTH campus at Hoa Lac, running in the browser with [three.js](https://threejs.org/).

Each building is a separate, clickable object: click one (or pick it from the list) to see its name, height and footprint.

**Controls:** left-drag to rotate, right-drag to pan, mouse wheel to zoom.

## Run locally

The page loads its files with `fetch`, so it has to be served over HTTP, not opened as a file:

```
python -m http.server 8000
```

Then open <http://localhost:8000/>.

## Files

| File | Content |
|---|---|
| `index.html`, `main.js`, `style.css` | The viewer (three.js 0.170 from jsDelivr, no build step) |
| `campus.glb` | Buildings and ground, one node per building |
| `tex/` | Baked colour texture of each building |
| `ground_campus.jpg` | Top-down ground texture |
| `trees.glb`, `trees.json` | Tree models and their positions (instanced) |
| `scene.json` | Building list: id, label, group, height, footprint |

## How the model was made

The scene is built procedurally in Blender 5.3 and exported to glTF. The layout follows the school's aerial design render, photos of the physical architectural model, and satellite imagery of the site. It is an approximation, not survey data: the campus is still under construction and its design changed across versions.
