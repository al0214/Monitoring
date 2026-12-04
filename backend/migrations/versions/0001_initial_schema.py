"""Create the initial monitoring schema.

Revision ID: 0001_initial
"""
from alembic import op
import sqlalchemy as sa

from app.database import Base
from app import models  # noqa: F401

revision = "0001_initial"
down_revision = None
branch_labels = None
depends_on = None


def upgrade() -> None:
    bind = op.get_bind()
    Base.metadata.create_all(bind=bind, checkfirst=True)
    inspector = sa.inspect(bind)
    existing = {column["name"] for column in inspector.get_columns("logs")}
    additions = {
        "project_id": sa.Integer(),
        "exporter_id": sa.Integer(),
        "container_name": sa.String(160),
        "service": sa.String(160),
        "request_id": sa.String(160),
        "details": sa.Text(),
        "stack_trace": sa.Text(),
    }
    for name, column_type in additions.items():
        if name not in existing:
            op.add_column("logs", sa.Column(name, column_type, nullable=True))


def downgrade() -> None:
    # Initial schema is intentionally retained; data deletion is not automatic.
    pass
