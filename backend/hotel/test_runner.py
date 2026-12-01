"""
Test runner for OmniHotel.

Default: Django's normal behaviour — create and destroy a separate `test_<db>` database (the DB role needs CREATEDB).

Schema-isolated mode (for roles WITHOUT CREATEDB): set DJANGO_TEST_SCHEMA, e.g.

    DJANGO_TEST_SCHEMA=omnihotel_test python manage.py test

The tests then run inside a throwaway schema of the existing database:
  * the connection's search_path is pinned to ONLY that schema (verified before anything runs), so every
    table the tests create, read or write lives there — the real data in `public` is never visible;
  * row counts of the real `public` tables are recorded before and compared after the run (abort on change);
  * only the throwaway schema is dropped at the end.
"""
import os
import re

from django.db import connections
from django.test.runner import DiscoverRunner

SAFE_SCHEMA = re.compile(r'^[a-z_][a-z0-9_]*test[a-z0-9_]*$')  # must contain "test"; never "public"
GUARDED_TABLES = ['hotel_hotel', 'accounts_user', 'hotel_reservation', 'hotel_invoice', 'hotel_payment', 'hotel_charge',
                  'hotel_housekeepingtask', 'hotel_auditlog']


class OmniTestRunner(DiscoverRunner):
    def _schema(self):
        schema = os.environ.get('DJANGO_TEST_SCHEMA', '').strip()
        if schema and (not SAFE_SCHEMA.match(schema) or schema == 'public'):
            raise RuntimeError(f'Refusing to use schema {schema!r}: name must contain "test" and not be "public".')
        return schema

    def _public_counts(self, conn):
        counts = {}
        with conn.cursor() as c:
            for t in GUARDED_TABLES:
                c.execute('SELECT to_regclass(%s)', [f'public.{t}'])
                if c.fetchone()[0]:
                    c.execute(f'SELECT count(*) FROM public."{t}"')  # noqa: S608 — fixed table names
                    counts[t] = c.fetchone()[0]
        return counts

    def setup_databases(self, **kwargs):
        schema = self._schema()
        if not schema:
            return super().setup_databases(**kwargs)
        conn = connections['default']
        self._real_counts = self._public_counts(conn)
        with conn.cursor() as c:
            c.execute(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE')  # only the throwaway test schema
            c.execute(f'CREATE SCHEMA "{schema}"')
        conn.close()
        options = conn.settings_dict.setdefault('OPTIONS', {})
        self._old_options = options.get('options')
        options['options'] = f'-c search_path={schema}'
        with conn.cursor() as c:
            c.execute('SELECT current_schemas(false)')
            visible = list(c.fetchone()[0])
        if visible != [schema]:
            raise RuntimeError(f'search_path isolation failed (visible schemas: {visible}); aborting before any test runs.')
        if self.verbosity:
            print(f'Schema-isolated test run in "{schema}" (real data in "public" is not visible). '
                  f'Guarded public row counts: {self._real_counts}')
        from django.core.management import call_command
        call_command('migrate', verbosity=0, interactive=False, database='default', run_syncdb=False)
        return [('schema', schema)]

    def teardown_databases(self, old_config, **kwargs):
        if not (old_config and old_config[0][0] == 'schema'):
            return super().teardown_databases(old_config, **kwargs)
        schema = old_config[0][1]
        conn = connections['default']
        conn.close()
        options = conn.settings_dict['OPTIONS']
        if self._old_options is None:
            options.pop('options', None)
        else:
            options['options'] = self._old_options
        with conn.cursor() as c:
            c.execute(f'DROP SCHEMA IF EXISTS "{schema}" CASCADE')
        after = self._public_counts(conn)
        if after != self._real_counts:
            raise RuntimeError(f'Real data changed during tests! before={self._real_counts} after={after}')
        if self.verbosity:
            print(f'Dropped test schema "{schema}". Real public data unchanged: {after == self._real_counts} {after}')
