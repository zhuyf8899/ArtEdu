BEGIN;
CREATE TABLE learning_bookmarks (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 kind TEXT NOT NULL CHECK (kind IN ('atom','tool')),
 target_id TEXT NOT NULL,
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,kind,target_id)
);
CREATE TABLE conversation_copies (
 user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 id UUID NOT NULL,
 title TEXT NOT NULL,
 messages JSONB NOT NULL CHECK (jsonb_typeof(messages) = 'array'),
 created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
 PRIMARY KEY(user_id,id)
);
COMMIT;
