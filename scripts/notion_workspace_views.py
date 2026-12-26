"""Translate captured Notion database views and schemas into Obsidian Bases."""
import json
from urllib.parse import unquote
from uuid import UUID


def quote(value):
    return json.dumps(value, ensure_ascii=False)


FIELD_TYPES = {
    "title": "text", "rich_text": "text", "text": "text", "url": "text",
    "email": "text", "phone_number": "text", "number": "number", "checkbox": "checkbox",
    "date": "date", "select": "select", "status": "select", "multi_select": "multi-select",
    "relation": "relation", "people": "people", "file": "attachment", "files": "attachment",
}
DIRECTIONS = {"ascending": "ASC", "descending": "DESC"}
COMPARISONS = {"equals": "==", "does_not_equal": "!=", "greater_than": ">", "less_than": "<",
               "greater_than_or_equal_to": ">=", "less_than_or_equal_to": "<="}


def record_metadata(schema, folder, source_id):
    """Build nebulaRecords for a source's property map and normalized source UUID."""
    fields = {}
    for name, definition in schema.items():
        kind = definition.get("type", "").replace("-", "_")
        if kind not in FIELD_TYPES:
            # Includes formula/rollup results and system-managed values.
            # Leave the presentation type open for inference from their snapshots.
            fields[name] = {"readOnly": True}
            continue
        field = {"type": FIELD_TYPES[kind]}
        if kind == "date" and definition.get("nf_datetime"):
            field["type"] = "datetime"
        if kind == "relation":
            relation = definition.get("relation") or definition
            reference = relation.get("data_source_id") or relation.get("dataSourceUrl") or definition.get("dataSourceUrl")
            if reference:
                target = str(UUID(reference.strip("{}").removeprefix("collection://")))
                field.update(targetCollection=target, targetFolder=f"{folder}/Records/{target}")
                dual = relation.get("dual_property") or {}
                inverse = dual.get("synced_property_name")
                if relation.get("type") != "single_property" and isinstance(inverse, str) and inverse.strip():
                    field["inverseProperty"] = inverse
        if kind == "people":
            field["people"] = definition.get("nf_people", [])
        if field["type"] in ("select", "multi-select"):
            options = definition.get(kind, {}).get("options", definition.get("options", []))
            field["options"] = [option["name"] if isinstance(option, dict) else option for option in options]
            colors = {option["name"]: option["color"] for option in options
                      if isinstance(option, dict) and isinstance(option.get("color"), str) and option["color"]}
            if colors:
                field["optionColors"] = colors
        fields[name] = field
    return {"folder": folder + "/Records/" + source_id, "defaults": {"nf_source_collection": source_id},
            "fields": fields}


def active_quick_filter(rule):
    if rule.get("type") == "group":
        return any(active_quick_filter(child) for child in rule["filters"])
    if "resultFilter" in rule:
        return active_quick_filter(rule["resultFilter"])
    return (rule["operator"] in ("is_empty", "is_not_empty") or
            rule.get("value", {}).get("value") is not None)


def table_filter(rule, local_id, record_path):
    if rule.get("type") == "group":
        operator = rule["operator"]
        if operator not in ("and", "or"):
            raise ValueError(f"Unsupported Notion filter group {operator}")
        return {operator: [table_filter(child, local_id, record_path) for child in rule["filters"]]}
    field = "note[" + quote(rule["property"]) + "]"
    op = rule["operator"]
    if op == "every" and rule.get("propertyType") == "formula":
        return table_filter(rule["resultFilter"], local_id, record_path)
    if op in ("is_empty", "is_not_empty"):
        return ("!" if op == "is_not_empty" else "") + field + ".isEmpty()"
    value = rule.get("value", {}).get("value")
    if value is None:
        raise ValueError(f"Missing active filter value for {op}")
    if op == "checkbox_is" and isinstance(value, bool):
        return field if value else "!" + field
    if op in COMPARISONS:
        return field + " " + COMPARISONS[op] + " " + quote(value)
    if op in ("enum_is", "string_is", "enum_is_not"):
        return field + (" != " if op == "enum_is_not" else " == ") + quote(value)
    if op == "string_contains":
        return field + " && " + field + ".contains(" + quote(value) + ")"
    if op == "multi_contains" and isinstance(value, str):
        return "list(" + field + ").contains(" + quote(value) + ")"
    if op == "relation_contains":
        path = record_path[local_id(value)].removesuffix(".md")
        return "list(" + field + ").contains(link(" + quote(path) + "))"
    raise ValueError(f"Unsupported Notion filter {op}")


def native_filter(rule, resolve):
    """Convert a REST view filter to the same expression tree as an MCP view."""
    for operator in ("and", "or"):
        if operator in rule:
            return {"type": "group", "operator": operator,
                    "filters": [native_filter(child, resolve) for child in rule[operator]]}
    field = resolve(rule["property"])
    condition = rule.get("formula", rule)
    pairs = [(k, v) for k, v in condition.items() if k not in ("property", "type")]
    if len(pairs) != 1 or not isinstance(pairs[0][1], dict) or len(pairs[0][1]) != 1:
        raise ValueError("Unsupported Notion filter condition on " + field)
    kind, comparison = pairs[0]
    operator, value = next(iter(comparison.items()))
    if kind in ("select", "status") and operator in ("equals", "does_not_equal") and isinstance(value, list):
        if not value or not all(isinstance(choice, str) for choice in value):
            raise ValueError("Invalid Notion option filter on " + field)
        return {"type": "group", "operator": "or" if operator == "equals" else "and",
                "filters": [{"property": field, "operator": operator, "value": {"value": choice}} for choice in value]}
    if kind == "multi_select" and operator == "contains":
        operator = "multi_contains"
    if operator == "contains" and kind in ("relation", "title", "string", "rich_text"):
        operator = "relation_contains" if kind == "relation" else "string_contains"
    if kind == "checkbox" and operator == "equals":
        operator = "checkbox_is"
    return {"property": field, "operator": operator, "value": {"value": value}}


def native_table(view, schema, title):
    """Resolve raw REST property IDs, which may be URL-escaped in the schema only."""
    ids = {unquote(p["id"]): name for name, p in schema.items() if isinstance(p.get("id"), str)}

    def resolve(key, name=None):
        match = ids.get(unquote(key or "")) or name or key
        if match not in schema:
            raise ValueError(f"Unknown Notion property {match} in view {view['name']}")
        return match

    config = view["configuration"]
    fields, widths = [], {}
    for column in config.get("properties", []):
        if column.get("visible") is False:
            continue
        name = resolve(column.get("property_id"), column.get("property_name"))
        fields.append(name)
        if column.get("width") is not None:
            widths[name] = column["width"]
    result = {**view, "displayProperties": fields, "columnWidths": widths,
              "sorts": [{"property": resolve(sort["property"]), "direction": sort["direction"]}
                        for sort in view.get("sorts") or []]}
    filters = [native_filter(view["filter"], resolve)] if view.get("filter") else []
    # Empty quick-filter dictionaries only pin a control to the toolbar.
    for key, condition in (view.get("quick_filters") or {}).items():
        if condition:
            filters.append(native_filter({"property": key, **condition}, resolve))
    if filters:
        result["advancedFilter"] = (filters[0] if len(filters) == 1 else
                                    {"type": "group", "operator": "and", "filters": filters})
    if config.get("group_by") and view["type"] == "table":
        group = config["group_by"]
        name = resolve(group.get("property_id"), group.get("property_name"))
        config = {**config, "group_by": {**group, "property_name": name}}
    if view["type"] == "chart" and config.get("chart_type") == "line":
        axis = config["y_axis"]
        if axis.get("aggregator") not in ("sum", "max", "min", "average", "count", "median") or config.get("sort", "x_ascending") not in ("x_ascending", "x_descending"):
            raise ValueError(f"Unsupported Notion chart configuration in {view['name']}")
        field = lambda item: resolve(item.get("property_id"), item.get("property_name"))
        x = field(config["x_axis"])
        y = field(axis) if axis["aggregator"] != "count" or axis.get("property_id") or axis.get("property_name") else None
        unit = config["x_axis"].get("group_by")
        if isinstance(unit, dict):
            unit = unit.get("date_by") or unit.get("group_by")
        series = field(config["stack_by"]) if config.get("stack_by") else None
        result.update(type="line", displayProperties=list(dict.fromkeys(k for k in (x, y, series) if k)),
                      layout={"x": x, "y": y, "series": series, "aggregate": axis["aggregator"],
                              "xOrder": "descending" if config.get("sort") == "x_descending" else None,
                              "period": unit if unit in ("year", "quarter", "month", "week", "day") else None,
                              "labels": bool(config.get("show_data_labels")), "fill": not config.get("hide_line_fill_area"),
                              "min": config.get("y_axis_min"), "max": config.get("y_axis_max"), "caption": config.get("caption")})
    elif view["type"] == "chart":
        # A chart remains a usable grouped table without the plugin.
        x, y = config["x_axis"], config["y_axis"]
        sort = config.get("sort", "x_ascending")
        if (config.get("chart_type") != "column" or y.get("aggregator") != "sum"
                or sort not in ("x_ascending", "x_descending")
                or x.get("group_by", {}).get("group_by", "exact") != "exact"):
            raise ValueError(f"Unsupported Notion chart configuration in {view['name']}")
        group = resolve(x.get("property_id"), x.get("property_name"))
        value = resolve(y.get("property_id"), y.get("property_name"))
        result.update(type="table", displayProperties=list(dict.fromkeys([title, group, value])),
                      summaries={value: "Sum"}, chart={"type": "column", "x": group, "y": value,
                      "aggregate": "sum", "sort": sort, "color": config.get("color_theme", "blue"),
                      "caption": config.get("caption") or ""})
        config = {"group_by": {"property_name": group, "group_by": {"sort": {"type": sort[2:]}}}}
    return result, config


def card_layout(kind, config, schema):
    ids = {unquote(p["id"]): name for name, p in schema.items() if isinstance(p.get("id"), str)}

    def field(ref):
        value = ids.get(unquote(ref.get("property_id") or "")) or ref.get("property_name")
        return value if value in schema else None

    if kind in ("calendar", "timeline"):
        def date_field(prefix):
            return field({"property_id": config.get(prefix + "property_id"),
                          "property_name": config.get(prefix + "property_name")})

        start = date_field("date_")
        end = date_field("end_date_") if kind == "timeline" else None
        if not start or (kind == "timeline" and not end and
                         (config.get("end_date_property_id") or config.get("end_date_property_name"))):
            raise ValueError("Calendar or timeline date property not found")
        if kind == "calendar":
            return {"defaultDate": start, "zoom": "week" if config.get("view_range") == "week" else "month",
                    "weekends": config.get("show_weekends") is not False}
        pref = config.get("preference") or {}
        zoom = pref.get("zoom_level")
        center = pref.get("center_timestamp")
        return {"defaultDate": start, "endDate": end, "showTable": config.get("show_table") is not False,
                "zoom": zoom if zoom in ("hours", "day", "week", "bi_week", "month", "quarter", "year", "5_years") else "month",
                "centerTimestamp": center if type(center) is int and abs(center) <= 2**53 - 1 else None}

    cover, group = config.get("cover") or {}, config.get("group_by") or {}
    mode = group.get("group_by")
    if mode and mode != "option" and not (isinstance(mode, dict) and mode.get("group_by") == "exact"):
        raise ValueError("Unsupported Notion card grouping mode")
    name = field(group)
    layout = {"cover": cover.get("type", "page_content_first" if kind == "gallery" else "none"),
              "coverProperty": field(cover), "size": config.get("cover_size", "medium"),
              "fit": config.get("cover_aspect", "cover"), "compact": config.get("card_layout") == "compact",
              "group": name, "groupSort": (group.get("sort") or {}).get("type", "manual"),
              "originalGroupMissing": bool(group and not name), "hideEmpty": bool(group.get("hide_empty_groups"))}
    if kind == "feed":
        dates = [k for k, v in schema.items() if v.get("type") == "date"]
        if len(dates) == 1:
            layout["defaultDate"] = dates[0]
    return layout


def column_wrap(config, schema, title, title_column):
    """Resolve Notion's per-view column preferences, including the synthetic title column."""
    names = {unquote(p["id"]): name for name, p in schema.items() if isinstance(p.get("id"), str)}
    result = {}
    for field in config.get("properties", []):
        if not isinstance(field.get("wrap"), bool):
            continue
        name = field.get("property_name") or names.get(unquote(field.get("property_id") or ""))
        if name in schema:
            result[title_column if name == title else "note." + name] = field["wrap"]
    return result


def make_base(views, schemas, folder, local_id, record_path, native_views, database_path=None):
    """Compile one database's ordered view list. record_path values are vault-relative."""
    base = {"filters": {"and": ['file.ext == "md"', "file.inFolder(" + quote(folder + "/Records") + ")"]},
            "formulas": {}, "properties": {}, "views": []}
    for reference in views:
        raw = native_views.get(reference["id"], reference)
        view = reference if "dataSourceUrl" in reference and raw.get("type") in (None, "table") else raw
        sid = local_id((view.get("data_source_id") or view.get("dataSourceUrl", "")).strip("{}"))
        schema = schemas[sid]["properties"]
        titles = [key for key, definition in schema.items() if definition["type"] == "title"]
        if len(titles) != 1:
            raise ValueError("Table source requires one title property")
        title = titles[0]
        if "data_source_id" in view:
            view, config = native_table(view, schema, title)
        else:
            config = raw["configuration"]
        if view["type"] not in ("table", "gallery", "board", "list", "feed", "line", "calendar", "timeline"):
            raise ValueError(f"Unsupported Notion view type {view['type']}")
        formula = "Nebula标题_" + title
        col = "formula." + formula
        base["formulas"][formula] = "file.asLink(note[" + quote(title) + "])"
        base["properties"][col] = {"displayName": title}
        fields = view.get("displayProperties") or ([title] if view["type"] != "table" else list(schema))

        def prop(name):
            if name not in schema:
                raise ValueError("Unknown Notion view property: " + name)
            return col if name == title else "note." + name

        filters = ["note.nf_source_collection == " + quote(sid)]
        active = [view["advancedFilter"]] if view.get("advancedFilter") else []
        active.extend(q["filter"] for q in view.get("simpleFilters", []) if active_quick_filter(q["filter"]))
        filters.extend(table_filter(rule, local_id, record_path) for rule in active)
        records = record_metadata(schema, folder, sid)
        tags = {name: ("multi" if field["type"] == "multi-select" else "single")
                for name, field in records["fields"].items() if field.get("type") in ("multi-select", "select")}
        local = {"type": "table", "name": view["name"], "filters": {"and": filters},
                 "order": [prop(n) for n in fields], "titleProperty": "note." + title,
                 "columnSize": {prop(n): w for n, w in view.get("columnWidths", {}).items()},
                 "nebulaTable": {"titleProperty": title, "titleColumn": col, "tags": tags,
                                 "wrap": config.get("wrap_cells", True),
                                 "attachments": [n for n, f in records["fields"].items()
                                                 if f.get("type") == "attachment"]},
                 "nebulaRecords": records}
        overrides = column_wrap(config, schema, title, col)
        if overrides:
            local["nebulaTable"]["columnWrap"] = overrides
        if view.get("sorts"):
            local["sort"] = [{"property": prop(s["property"]), "direction": DIRECTIONS[s["direction"]]}
                             for s in view["sorts"]]
        group = config.get("group_by")
        if view["type"] != "table":
            kind = view["type"]
            layout = view.get("layout") or card_layout(kind, config, schema)
            layout.update(kind=kind, sourceView=reference["id"], database=database_path)
            local["type"] = "nebula-" + kind
            local["nebulaLayout"] = {k: v for k, v in layout.items() if v is not None}
            if layout.get("group"):
                local["groupBy"] = {"property": prop(layout["group"]),
                                    "direction": DIRECTIONS.get(layout["groupSort"], "ASC")}
        elif group:
            mode = group["group_by"]
            if mode.get("group_by", "exact") != "exact":
                raise ValueError("Unsupported Notion grouping mode: " + str(mode.get("group_by")))
            local["groupBy"] = {"property": prop(group["property_name"]), "direction": DIRECTIONS[mode["sort"]["type"]]}
        if "frozen_column_index" in config:
            # The native table has no frozen-column setting; retain the source index exactly.
            local["nebulaNotionFrozenColumnIndex"] = config["frozen_column_index"]
        if view.get("summaries"):
            local["summaries"] = {prop(n): fn for n, fn in view["summaries"].items()}
        if view.get("chart"):
            chart = view["chart"]
            local["nebulaChart"] = {**chart, "x": prop(chart["x"]), "y": prop(chart["y"])}
        base["views"].append(local)
    return base
