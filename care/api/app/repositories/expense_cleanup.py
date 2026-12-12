from psycopg import Connection


def delete_expenses_of_removed_group(conn: Connection, owner_user_id: str, group_id: str) -> None:
    """Drops expenses of an event group whose last range is gone."""
    conn.execute(
        """
        delete from care.care_expenses
        where owner_user_id = %(owner)s and group_id = %(group)s
          and not exists (
            select 1 from care.care_event_ranges
            where owner_user_id = %(owner)s and group_id = %(group)s
          )
        """,
        {"owner": owner_user_id, "group": group_id},
    )
