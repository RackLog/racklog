package validation

// CollectionRequest creates or renames a collection.
type CollectionRequest struct {
	Name string `json:"name" validate:"required,max=100"`
	// Color is "#rrggbb" or empty, see IsColor.
	Color string `json:"color" validate:"max=7"`
}

// OrderCollectionsRequest lists the collections of an organization in the
// order they are to be shown.
type OrderCollectionsRequest struct {
	IDs []int `json:"ids" validate:"required,min=1"`
}
