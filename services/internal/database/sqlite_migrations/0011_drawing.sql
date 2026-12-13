CREATE TABLE new_documents (
    id TEXT DEFAULT (uuidv7()) NOT NULL,
    document_type text NOT NULL,
    name text NOT NULL,
    head_version_id TEXT,
    created_at TEXT DEFAULT (now()) NOT NULL,
    updated_at TEXT DEFAULT (now()) NOT NULL,
    workspace_name text DEFAULT 'Main' NOT NULL,
    description text DEFAULT '' NOT NULL,
    deleted_at TEXT,
    folder_id TEXT,
    last_opened_at TEXT,
    copied_from_document_id TEXT,
    owner_user_id TEXT NOT NULL,
    CONSTRAINT documents_document_type_check CHECK ((document_type IN ('PART', 'PRODUCT', 'DRAWING'))),
    CONSTRAINT documents_pkey PRIMARY KEY (id),
    CONSTRAINT documents_copied_from_document_id_fkey FOREIGN KEY (copied_from_document_id) REFERENCES documents(id) ON DELETE SET NULL,
    CONSTRAINT documents_folder_id_fkey FOREIGN KEY (folder_id) REFERENCES folders(id) ON DELETE SET NULL,
    CONSTRAINT documents_head_version_fk FOREIGN KEY (head_version_id) REFERENCES document_versions(id),
    CONSTRAINT documents_owner_user_id_fkey FOREIGN KEY (owner_user_id) REFERENCES users(id) ON DELETE RESTRICT,
    CHECK (id IS NULL OR (length(id)=36 AND substr(id,9,1)='-' AND substr(id,14,1)='-' AND substr(id,19,1)='-' AND substr(id,24,1)='-' AND length(replace(id,'-',''))=32 AND replace(id,'-','') NOT GLOB '*[^0-9a-f]*')),
    CHECK (head_version_id IS NULL OR (length(head_version_id)=36 AND substr(head_version_id,9,1)='-' AND substr(head_version_id,14,1)='-' AND substr(head_version_id,19,1)='-' AND substr(head_version_id,24,1)='-' AND length(replace(head_version_id,'-',''))=32 AND replace(head_version_id,'-','') NOT GLOB '*[^0-9a-f]*')),
    CHECK (folder_id IS NULL OR (length(folder_id)=36 AND substr(folder_id,9,1)='-' AND substr(folder_id,14,1)='-' AND substr(folder_id,19,1)='-' AND substr(folder_id,24,1)='-' AND length(replace(folder_id,'-',''))=32 AND replace(folder_id,'-','') NOT GLOB '*[^0-9a-f]*')),
    CHECK (copied_from_document_id IS NULL OR (length(copied_from_document_id)=36 AND substr(copied_from_document_id,9,1)='-' AND substr(copied_from_document_id,14,1)='-' AND substr(copied_from_document_id,19,1)='-' AND substr(copied_from_document_id,24,1)='-' AND length(replace(copied_from_document_id,'-',''))=32 AND replace(copied_from_document_id,'-','') NOT GLOB '*[^0-9a-f]*')),
    CHECK (owner_user_id IS NULL OR (length(owner_user_id)=36 AND substr(owner_user_id,9,1)='-' AND substr(owner_user_id,14,1)='-' AND substr(owner_user_id,19,1)='-' AND substr(owner_user_id,24,1)='-' AND length(replace(owner_user_id,'-',''))=32 AND replace(owner_user_id,'-','') NOT GLOB '*[^0-9a-f]*'))
);
INSERT INTO new_documents SELECT * FROM documents;
DROP TABLE documents;
ALTER TABLE new_documents RENAME TO documents;
CREATE INDEX documents_active_updated_idx ON documents (updated_at DESC) WHERE (deleted_at IS NULL);
CREATE INDEX documents_deleted_updated_idx ON documents (deleted_at DESC) WHERE (deleted_at IS NOT NULL);
CREATE INDEX documents_folder_type_idx ON documents (folder_id, document_type) WHERE (deleted_at IS NULL);
CREATE INDEX documents_folder_updated_idx ON documents (folder_id, updated_at DESC) WHERE (deleted_at IS NULL);
CREATE INDEX documents_name_search_idx ON documents (lower(name));
CREATE INDEX documents_recent_idx ON documents (last_opened_at DESC) WHERE ((deleted_at IS NULL) AND (last_opened_at IS NOT NULL));
