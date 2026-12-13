ALTER TABLE occccad.documents
  DROP CONSTRAINT documents_document_type_check,
  ADD CONSTRAINT documents_document_type_check CHECK (document_type IN ('PART', 'PRODUCT', 'DRAWING'));
