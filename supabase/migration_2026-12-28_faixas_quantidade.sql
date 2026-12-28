-- Desconto por quantidade: faixas de preço por produto
-- [{"qtd": 50, "preco1": 2.66, "preco2": 2.8, "desconto": "15%"}, ...]
-- Coluna nova e opcional: nada do que já existe muda. Rodar no SQL Editor do Supabase.
alter table public.products add column if not exists faixas jsonb;
