-- Navigation only. Membership is the latest event for a Part/Drawing pair.
CREATE TABLE drawing_mount_events (
    sequence INTEGER PRIMARY KEY,
    part_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    drawing_id TEXT NOT NULL REFERENCES documents(id) ON DELETE CASCADE,
    actor_id TEXT NOT NULL,
    request_id text NOT NULL,
    mounted boolean NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(actor_id,request_id)
);
CREATE INDEX drawing_mount_pair ON drawing_mount_events(part_id,drawing_id,sequence);
CREATE INDEX drawing_mount_document ON drawing_mount_events(drawing_id,part_id);
