import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_DRAWING_TOOLS } from '../../data/drawingToolsCatalog';
import {
  DEFAULT_FAVORITE_DRAWING_TOOLS,
  FAVORITE_DRAWING_TOOLS_STORAGE_KEY,
  getDrawingToolDoc,
  loadFavoriteDrawingTools,
  saveFavoriteDrawingTools,
  searchDrawingToolDocs,
  toggleFavoriteDrawingTool,
} from '../drawingToolDocs';

describe('drawingToolDocs & favorites helpers', () => {
  it('provides a complete Knowledge Base guide for every drawing tool in the catalog', () => {
    assert.ok(ALL_DRAWING_TOOLS.length > 20);
    for (const tool of ALL_DRAWING_TOOLS) {
      const doc = getDrawingToolDoc(tool.id);
      assert.equal(doc.id, tool.id);
      assert.ok(doc.title.toLowerCase().includes(tool.name.toLowerCase()));
      assert.ok(doc.application.length > 0);
      assert.ok(doc.howToDraw.length > 0);
      assert.ok(doc.tips.length > 0);
      assert.ok(doc.diagramCallout.length > 10);
    }
  });

  it('includes cross-linked horizontal_ray reference inside Ray documentation', () => {
    const rayDoc = getDrawingToolDoc('ray');
    const links = rayDoc.application.flat().filter((seg) => seg.linkToolId);
    assert.ok(links.some((l) => l.linkToolId === 'horizontal_ray'));
    assert.equal(rayDoc.diagramKind, 'ray');
  });

  it('searches drawing tools by name, category, and shortcut', () => {
    const rayHits = searchDrawingToolDocs('ray');
    assert.ok(rayHits.some((t) => t.id === 'ray'));
    assert.ok(rayHits.some((t) => t.id === 'horizontal_ray'));

    const shortcutHits = searchDrawingToolDocs('Alt+H');
    assert.ok(shortcutHits.some((t) => t.id === 'horizontal'));
  });

  it('toggles and persists favorite drawing tools safely', () => {
    const map = new Map<string, string>();
    const fakeStorage = {
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        map.set(k, v);
      },
    };

    assert.deepEqual(loadFavoriteDrawingTools(fakeStorage), DEFAULT_FAVORITE_DRAWING_TOOLS);

    const afterAdd = toggleFavoriteDrawingTool(['trendline'], 'ray');
    assert.deepEqual(afterAdd, ['trendline', 'ray']);
    const afterRemove = toggleFavoriteDrawingTool(afterAdd, 'trendline');
    assert.deepEqual(afterRemove, ['ray']);

    saveFavoriteDrawingTools(afterRemove, fakeStorage);
    assert.deepEqual(loadFavoriteDrawingTools(fakeStorage), ['ray']);

    map.set(
      FAVORITE_DRAWING_TOOLS_STORAGE_KEY,
      JSON.stringify(['ray', 'invalid_id', 'ray', 42])
    );
    assert.deepEqual(loadFavoriteDrawingTools(fakeStorage), ['ray']);
  });
});
