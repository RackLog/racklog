package main

import (
	"encoding/json"
	"fmt"
	"net/http"
	"testing"
	"time"

	"github.com/RackLog/racklog/backend/handlers"
	"github.com/RackLog/racklog/backend/models"
)

func createCollection(t *testing.T, name, color string) models.Collection {
	t.Helper()
	var c models.Collection
	wantStatus(t, "create collection "+name, http.StatusCreated,
		call(t, http.MethodPost, "/collections", map[string]string{"name": name, "color": color}, &c))
	return c
}

func listCollections(t *testing.T) map[int]models.Collection {
	t.Helper()
	var list []models.Collection
	wantStatus(t, "list collections", http.StatusOK, call(t, http.MethodGet, "/collections", nil, &list))
	byID := map[int]models.Collection{}
	for _, c := range list {
		byID[c.ID] = c
	}
	return byID
}

func searchIDs(t *testing.T, query string) map[int]models.MaterialSummary {
	t.Helper()
	var found []models.MaterialSummary
	wantStatus(t, "search "+query, http.StatusOK, call(t, http.MethodGet, "/materials?limit=10000&"+query, nil, &found))
	byID := map[int]models.MaterialSummary{}
	for _, m := range found {
		byID[m.ID] = m
	}
	return byID
}

func TestCollections(t *testing.T) {
	suffix := fmt.Sprint(time.Now().UnixNano())
	mt := createType(t, "Collection type "+suffix, 365)
	a := createCollection(t, "Kletterwald "+suffix, "#336699")
	b := createCollection(t, "Baumpflege "+suffix, "")

	t.Run("crud", func(t *testing.T) {
		wantStatus(t, "duplicate name", http.StatusConflict,
			call(t, http.MethodPost, "/collections", map[string]string{"name": a.Name}, nil))
		wantStatus(t, "bad color", http.StatusBadRequest,
			call(t, http.MethodPost, "/collections", map[string]string{"name": "x" + suffix, "color": "red"}, nil))
		wantStatus(t, "empty name", http.StatusBadRequest,
			call(t, http.MethodPost, "/collections", map[string]string{"name": "  "}, nil))
		if b.Position <= a.Position {
			t.Errorf("a new collection goes last: %d after %d", b.Position, a.Position)
		}

		var renamed models.Collection
		wantStatus(t, "rename", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/collections/%d", b.ID),
			map[string]string{"name": "Baum " + suffix, "color": "#00aa00"}, &renamed))
		if renamed.Name != "Baum "+suffix || renamed.Color != "#00aa00" {
			t.Errorf("renamed collection: %+v", renamed)
		}
		wantStatus(t, "rename onto a duplicate", http.StatusConflict, call(t, http.MethodPut, fmt.Sprintf("/collections/%d", b.ID),
			map[string]string{"name": a.Name}, nil))

		wantStatus(t, "order", http.StatusNoContent, call(t, http.MethodPost, "/collections/order", map[string][]int{"ids": {b.ID, a.ID}}, nil))
		list := listCollections(t)
		if list[b.ID].Position >= list[a.ID].Position {
			t.Errorf("order not applied: %+v", list)
		}
	})

	m1 := createMaterial(t, "COLL-1-"+suffix, mt.ID, "")
	m2 := createMaterial(t, "COLL-2-"+suffix, mt.ID, "")
	m3 := createMaterial(t, "COLL-3-"+suffix, mt.ID, "")

	t.Run("assign and filter", func(t *testing.T) {
		var created models.MaterialDetail
		wantStatus(t, "create in collection", http.StatusCreated, call(t, http.MethodPost, "/materials", map[string]any{
			"tag_id": "COLL-4-" + suffix, "material_type_id": mt.ID, "collection_id": a.ID,
		}, &created))
		if created.CollectionID == nil || *created.CollectionID != a.ID || created.CollectionName != a.Name {
			t.Errorf("created gear not in collection: %+v", created.MaterialSummary)
		}

		var updated models.MaterialDetail
		wantStatus(t, "update into collection", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", m1.ID), map[string]any{
			"alt_name": "x", "material_type_id": mt.ID, "collection_id": a.ID,
		}, &updated))
		if updated.CollectionID == nil || *updated.CollectionID != a.ID {
			t.Errorf("updated gear not in collection: %+v", updated.MaterialSummary)
		}
		// Without collection_id the collection is left alone.
		wantStatus(t, "update without collection", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", m1.ID), map[string]any{
			"alt_name": "y", "material_type_id": mt.ID,
		}, &updated))
		if updated.CollectionID == nil || *updated.CollectionID != a.ID {
			t.Errorf("an update without collection_id changed the collection: %+v", updated.MaterialSummary)
		}

		inA := searchIDs(t, fmt.Sprintf("collection=%d", a.ID))
		if _, ok := inA[m1.ID]; !ok || len(inA) != 2 {
			t.Errorf("collection filter: %v", inA)
		}
		if inA[m1.ID].CollectionName != a.Name {
			t.Errorf("summary lacks the collection name: %+v", inA[m1.ID])
		}
		none := searchIDs(t, "collection=none")
		if _, ok := none[m2.ID]; !ok {
			t.Errorf("gear in no collection not found with collection=none")
		}
		if _, ok := none[m1.ID]; ok {
			t.Errorf("gear in a collection found with collection=none")
		}
		wantStatus(t, "bad filter", http.StatusBadRequest, call(t, http.MethodGet, "/materials?collection=abc", nil, nil))

		if got := listCollections(t)[a.ID].MaterialCount; got != 2 {
			t.Errorf("material_count: want 2, got %d", got)
		}

		// 0 takes the gear out.
		var out models.MaterialDetail
		wantStatus(t, "update out of collection", http.StatusOK, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", created.ID), map[string]any{
			"material_type_id": mt.ID, "collection_id": 0,
		}, &out))
		if out.CollectionID != nil {
			t.Errorf("collection_id 0 did not take the gear out: %+v", out.MaterialSummary)
		}
	})

	t.Run("bulk", func(t *testing.T) {
		wantStatus(t, "bulk into b", http.StatusOK, call(t, http.MethodPost, "/materials/bulk-update", map[string]any{
			"uuids": []string{m2.UUID, m3.UUID}, "collection_id": b.ID,
		}, nil))
		inB := searchIDs(t, fmt.Sprintf("collection=%d", b.ID))
		if len(inB) != 2 {
			t.Errorf("bulk into collection: %v", inB)
		}
		wantStatus(t, "bulk out", http.StatusOK, call(t, http.MethodPost, "/materials/bulk-update", map[string]any{
			"uuids": []string{m3.UUID}, "collection_id": 0,
		}, nil))
		if getMaterial(t, m3.ID).CollectionID != nil {
			t.Error("bulk collection_id 0 did not take the gear out")
		}
		if getMaterial(t, m2.ID).CollectionID == nil {
			t.Error("bulk changed gear it was not given")
		}
	})

	t.Run("isolation", func(t *testing.T) {
		strangerToken, strangerOrg := mustRegister(uniqueEmail("collector"), "Collection stranger")
		var theirs models.Collection
		rec := send(http.MethodPost, "/collections", strangerToken, strangerOrg, map[string]string{"name": "Fremd " + suffix})
		wantStatus(t, "stranger creates collection", http.StatusCreated, rec.Code)
		json.Unmarshal(rec.Body.Bytes(), &theirs)

		// The same name is fine in another organization.
		rec = send(http.MethodPost, "/collections", strangerToken, strangerOrg, map[string]string{"name": a.Name})
		wantStatus(t, "same name elsewhere", http.StatusCreated, rec.Code)

		var list []models.Collection
		json.Unmarshal(send(http.MethodGet, "/collections", strangerToken, strangerOrg, nil).Body.Bytes(), &list)
		for _, c := range list {
			if c.ID == a.ID || c.ID == b.ID {
				t.Errorf("stranger sees a foreign collection: %+v", c)
			}
		}

		path := fmt.Sprintf("/collections/%d", a.ID)
		wantStatus(t, "rename foreign", http.StatusNotFound, send(http.MethodPut, path, strangerToken, strangerOrg, map[string]string{"name": "hijack"}).Code)
		wantStatus(t, "delete foreign", http.StatusNotFound, send(http.MethodDelete, path, strangerToken, strangerOrg, nil).Code)
		wantStatus(t, "order foreign", http.StatusBadRequest, send(http.MethodPost, "/collections/order", strangerToken, strangerOrg, map[string][]int{"ids": {a.ID}}).Code)

		wantStatus(t, "create with foreign collection", http.StatusBadRequest, call(t, http.MethodPost, "/materials", map[string]any{
			"tag_id": "COLL-5-" + suffix, "material_type_id": mt.ID, "collection_id": theirs.ID,
		}, nil))
		wantStatus(t, "update with foreign collection", http.StatusBadRequest, call(t, http.MethodPut, fmt.Sprintf("/materials/%d", m1.ID), map[string]any{
			"material_type_id": mt.ID, "collection_id": theirs.ID,
		}, nil))
		wantStatus(t, "bulk with foreign collection", http.StatusBadRequest, call(t, http.MethodPost, "/materials/bulk-update", map[string]any{
			"uuids": []string{m1.UUID}, "collection_id": theirs.ID,
		}, nil))
		if _, ok := listCollections(t)[a.ID]; !ok {
			t.Error("collection gone after a stranger's attempts")
		}
	})

	t.Run("roles", func(t *testing.T) {
		viewer, _ := joinAs(t, handlers.RoleViewer)
		wantStatus(t, "viewer lists", http.StatusOK, send(http.MethodGet, "/collections", viewer, testOrganization, nil).Code)
		wantStatus(t, "viewer creates", http.StatusForbidden, send(http.MethodPost, "/collections", viewer, testOrganization, map[string]string{"name": "v" + suffix}).Code)
		wantStatus(t, "viewer deletes", http.StatusForbidden, send(http.MethodDelete, fmt.Sprintf("/collections/%d", a.ID), viewer, testOrganization, nil).Code)
	})

	t.Run("delete leaves the gear without a collection", func(t *testing.T) {
		wantStatus(t, "delete", http.StatusNoContent, call(t, http.MethodDelete, fmt.Sprintf("/collections/%d", a.ID), nil, nil))
		wantStatus(t, "delete again", http.StatusNotFound, call(t, http.MethodDelete, fmt.Sprintf("/collections/%d", a.ID), nil, nil))
		detail := getMaterial(t, m1.ID)
		if detail.CollectionID != nil || detail.CollectionName != "" {
			t.Errorf("gear still in the deleted collection: %+v", detail.MaterialSummary)
		}
	})
}
