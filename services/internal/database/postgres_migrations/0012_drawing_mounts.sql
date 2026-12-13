-- Navigation only. Membership is the latest event for a Part/Drawing pair.
CREATE TABLE occccad.drawing_mount_events (
    sequence bigserial PRIMARY KEY,
    part_id uuid NOT NULL REFERENCES occccad.documents(id) ON DELETE CASCADE,
    drawing_id uuid NOT NULL REFERENCES occccad.documents(id) ON DELETE CASCADE,
    actor_id uuid NOT NULL,
    request_id text NOT NULL,
    mounted boolean NOT NULL,
    created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
    UNIQUE(actor_id,request_id)
);
CREATE INDEX drawing_mount_pair ON occccad.drawing_mount_events(part_id,drawing_id,sequence);
CREATE INDEX drawing_mount_document ON occccad.drawing_mount_events(drawing_id,part_id);
