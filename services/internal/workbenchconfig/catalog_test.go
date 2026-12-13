package workbenchconfig

import (
	"encoding/json"
	"strings"
	"testing"
)

func TestCatalogReferencesAndPositionOrdering(t *testing.T) {
	c, err := Read()
	if err != nil {
		t.Fatal(err)
	}
	if len(c.Documents) != 3 || len(c.Commands) < 100 {
		t.Fatal("existing capabilities lost")
	}
	c.Placements = append(c.Placements, Placement{TabID: "PART_DESIGN.document", GroupID: "view-navigation", Order: -10})
	if err := c.Validate(); err != nil {
		t.Fatal(err)
	}
	bars := c.Toolbars()
	last := bars[len(bars)-1]
	if last.SortOrder != -10 || last.TabIDs[0] != "PART_DESIGN.document" || last.Items[0].CommandID != "view.fit" {
		t.Fatal("position did not preserve independent order")
	}
	for _, mutate := range []func(*Catalog){
		func(c *Catalog) { c.Commands = append(c.Commands, c.Commands[0]) },
		func(c *Catalog) { c.Groups[0].Commands[0].CommandID = "missing" },
		func(c *Catalog) { c.Placements[0].TabID = "missing" },
		func(c *Catalog) { c.Commands[0].IconKey = "missing" },
		func(c *Catalog) { c.Commands[0].EnabledWhen = Condition{Fact: "unknown", Equals: true} },
		func(c *Catalog) { c.Commands[0].EnabledWhen = Condition{Fact: "targetType", Equals: "UNREGISTERED"} },
		func(c *Catalog) { c.Contexts = nil },
		func(c *Catalog) { c.Icons["select"] = Icon{Resource: "https://invalid/icon.svg"} },
	} {
		c, err := Read()
		if err != nil {
			t.Fatal(err)
		}
		mutate(&c)
		if c.Validate() == nil {
			t.Fatal("invalid catalog published")
		}
	}
}

func TestCatalogIsDetachedFromStorage(t *testing.T) {
	// Returned objects may be changed by a caller without changing the embedded source.
	first, _ := Read()
	first.Commands[0].Name = "changed"
	second, _ := Read()
	if second.Commands[0].Name == "changed" {
		t.Fatal("catalog mutation escaped read")
	}
	encoded, err := json.Marshal(second)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := Parse(encoded); err != nil {
		t.Fatal(err)
	}
}

// These presentation assertions moved from the retired database seed test to
// the sole catalog source; migration tests continue to prove history retention.
func TestSketchCatalogRetainsExistingCapabilities(t *testing.T) {
	c, err := Read()
	if err != nil {
		t.Fatal(err)
	}
	commands := map[string]Command{}
	for _, command := range c.Commands {
		commands[command.ID] = command
	}
	for _, id := range []string{"sketch.edit.scale", "sketch.edit.quick_trim", "sketch.edit.rotate", "sketch.normal"} {
		if _, ok := commands[id]; ok {
			t.Fatalf("obsolete command %s", id)
		}
	}
	for _, id := range []string{"sketch.autoConstraints", "sketch.slot", "sketch.arc_slot", "sketch.common_tangent", "sketch.circle.three_point", "sketch.arc.three_point", "sketch.rectangle.center", "sketch.rectangle.oriented", "sketch.ellipse", "sketch.elliptical_arc", "sketch.spline.control", "sketch.constraint.collinear", "sketch.constraint.horizontal_distance", "sketch.constraint.vertical_distance", "sketch.constraint.major_radius", "sketch.constraint.minor_radius"} {
		if _, ok := commands[id]; !ok {
			t.Fatalf("missing sketch command %s", id)
		}
	}
	for id, text := range map[string]string{"sketch.point": "C 切换", "sketch.line": "两个点", "sketch.polyline": "T 切换", "sketch.spline": "拟合点"} {
		if !strings.Contains(commands[id].HelpText, text) {
			t.Fatalf("lost help for %s", id)
		}
	}
	edit, polygons, arcs := 0, 0, 0
	families := map[string]bool{}
	for _, group := range c.Groups {
		for _, item := range group.Commands {
			if item.GroupKey == "more" {
				t.Fatal("obsolete overflow group")
			}
			if group.ID == "sketch-edit" && strings.HasPrefix(item.CommandID, "sketch.") {
				edit++
			}
			if group.ID == "sketch-dimensional-constraints" {
				families[item.GroupKey] = true
			}
			if item.GroupKey == "variants:polygon" {
				polygons++
			}
			if group.ID == "sketch-profiles" && item.GroupKey == "variants:arc" {
				arcs++
			}
		}
	}
	if edit != 17 || len(families) != 3 || polygons != 2 || arcs != 3 {
		t.Fatalf("sketch placement drift edit=%d families=%d polygons=%d arcs=%d", edit, len(families), polygons, arcs)
	}
}
func TestCatalogRejectsPartialAndUnsafeConfiguration(t *testing.T) {
	for _, input := range [][]byte{[]byte(`{"schemaVersion":1,"schemaVersion":1}`), []byte(`{"schemaVersion":1,"unknown":true}`), append(append([]byte{}, builtin...), []byte(` {}`)...)} {
		if _, err := Parse(input); err == nil {
			t.Fatal("invalid JSON accepted")
		}
	}
	for _, mutate := range []func(*Catalog){
		func(c *Catalog) { c.Icons["select"] = Icon{Resource: "/assets/../private.svg"} },
		func(c *Catalog) { c.Icons["select"] = Icon{Elements: []Element{{Tag: "script"}}} },
		func(c *Catalog) { c.Commands[0].EnabledWhen = Condition{Fact: "busy", Equals: "true"} },
	} {
		c, _ := Read()
		mutate(&c)
		if c.Validate() == nil {
			t.Fatal("unsafe configuration accepted")
		}
	}
}

func TestDebugCatalogSeparatesDiagnosticCommands(t *testing.T) {
	c, err := Read()
	if err != nil {
		t.Fatal(err)
	}
	debugTabs := map[string]bool{}
	for _, tab := range c.Tabs {
		if tab.Name == "DEBUG" {
			debugTabs[tab.ID] = true
		}
	}
	if len(debugTabs) != 4 {
		t.Fatal("missing context-specific DEBUG tabs", debugTabs)
	}
	commands := map[string]Command{}
	for _, command := range c.Commands {
		commands[command.ID] = command
	}
	if _, ok := commands["debug.download"]; ok {
		t.Fatal("ambiguous diagnostic dispatcher retained")
	}
	for _, id := range []string{"debug.part", "debug.assembly"} {
		if commands[id].Implementation != "handler" {
			t.Fatal("missing independent diagnostic registration", id)
		}
	}
	for _, placement := range c.Placements {
		if placement.GroupID == "debug" && !debugTabs[placement.TabID] {
			t.Fatal("diagnostics outside DEBUG tab")
		}
	}
}

func TestDMUSimulationIsOneDialogCommand(t *testing.T) {
	c, err := Read()
	if err != nil {
		t.Fatal(err)
	}
	retired := map[string]bool{}
	for _, action := range []string{"play", "pause", "previous", "next", "reset", "cancel", "results"} {
		retired["dmu."+action] = true
	}
	found := map[string]bool{}
	for _, command := range c.Commands {
		if retired[command.ID] {
			t.Fatalf("dialog control leaked into command search: %s", command.ID)
		}
		if command.ID == "dmu.run" {
			if command.Implementation != "form" {
				t.Fatalf("simulation entry must open a dialog: %s", command.ID)
			}
			found[command.ID] = true
		}
	}
	if len(found) != 1 {
		t.Fatal("missing simulation entry")
	}
	for _, group := range c.Groups {
		if group.ID == "dmu-playback" {
			t.Fatal("playback controls must not form a global toolbar")
		}
		for _, command := range group.Commands {
			if retired[command.CommandID] {
				t.Fatal("retired playback placement")
			}
		}
	}
}

func TestModelingMeasurementAndParametersAreSeparateCategories(t *testing.T) {
	c, err := Read()
	if err != nil {
		t.Fatal(err)
	}
	tabs := map[string]Tab{}
	for _, tab := range c.Tabs {
		tabs[tab.ID] = tab
	}
	if tabs["PART_DESIGN.model"].Name != "实体" || tabs["PART_DESIGN.wireframe-surface"].Name != "线框与曲面" || tabs["PART_DESIGN.wireframe-surface"].Workbench != "PART_DESIGN" {
		t.Fatal("solid and surface must be sibling tabs of Part Design")
	}
	for _, context := range c.Contexts {
		if context.ID == "WIREFRAME_SURFACE" {
			t.Fatal("surface commands must not switch workbench contexts")
		}
		if context.ID == "PART_DESIGN" {
			if len(context.Tabs) < 2 || context.Tabs[0] != "PART_DESIGN.model" || context.Tabs[1] != "PART_DESIGN.wireframe-surface" {
				t.Fatal("Part Design hides the surface tab", context.Tabs)
			}
		}
	}
	groups := map[string]Group{}
	for _, group := range c.Groups {
		groups[group.ID] = group
	}
	if _, exists := groups["sketch-generators"]; exists {
		t.Fatal("solid commands mixed into Sketcher")
	}
	for _, workbench := range []string{"PART_DESIGN", "SKETCHER", "ASSEMBLY_DESIGN"} {
		categories := []string{"model", "parameters", "view"}
		if workbench != "SKETCHER" {
			categories = append(categories, "measurement")
		}
		for _, category := range categories {
			if _, exists := tabs[workbench+"."+category]; !exists {
				t.Fatalf("missing category %s.%s", workbench, category)
			}
		}
	}
	for _, context := range c.Contexts {
		if context.ID == "DRAWING" {
			if len(context.Tabs) != 1 || tabs[context.Tabs[0]].Section != "draft" {
				t.Fatal("drawing requires a dedicated drafting tab")
			}
			continue
		}
		if context.ID == "KINEMATICS_DMU" {
			continue
		}
		found := map[string]bool{}
		for _, id := range context.Tabs {
			found[tabs[id].Section] = true
		}
		categories := []string{"model", "parameters", "view"}
		if context.ID != "SKETCHER" {
			categories = append(categories, "measurement")
		} else if found["measurement"] {
			t.Fatal("empty measurement category in Sketcher")
		}
		for _, category := range categories {
			if !found[category] {
				t.Fatalf("context %s hides category %s", context.ID, category)
			}
		}
	}
	for _, placement := range c.Placements {
		tab := tabs[placement.TabID]
		if tab.Workbench == "SKETCHER" && placement.GroupID == "measurement" {
			t.Fatal("3D measurement is unavailable in Sketcher")
		}
		if placement.GroupID == "sketch-dimensional-constraints" && (tab.Workbench != "SKETCHER" || tab.Section != "model") {
			t.Fatal("dimensions are sketch constraints, not measurement commands")
		}
		if placement.GroupID == "measurement" && tab.Section != "measurement" {
			t.Fatalf("measurement mixed into %s", tab.ID)
		}
		if (placement.GroupID == "part-knowledge" || placement.GroupID == "product-interface") && tab.Section != "parameters" {
			t.Fatalf("interfaces mixed into %s", tab.ID)
		}
		if tab.Workbench == "SKETCHER" && tab.Section == "model" {
			for _, item := range groups[placement.GroupID].Commands {
				if strings.HasPrefix(item.CommandID, "part.") && item.CommandID != "part.pattern.linear" {
					t.Fatalf("solid command in Sketcher: %s", item.CommandID)
				}
			}
		}
	}
}
