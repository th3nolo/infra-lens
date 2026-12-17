//go:build ignore

// This optional helper parses committed bytes sent on stdin. It does not
// load Go modules, see a target file system, or run any target code.
package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"os"
)

type source struct {
	File string `json:"file"`
	Text string `json:"text"`
}

type query struct {
	ImportPath string   `json:"importPath"`
	Package    string   `json:"package"`
	Symbol     string   `json:"symbol"`
	Targets    []source `json:"targets"`
	Sources    []source `json:"sources"`
}

type location struct {
	File string `json:"file"`
	Line int    `json:"line"`
}

type result struct {
	Status      string     `json:"status"`
	Definitions []location `json:"definitions"`
	Calls       []location `json:"calls"`
	Unparsed    []string   `json:"unparsed"`
}

type targetImporter struct {
	pkg *types.Package
}

func (i targetImporter) Import(path string) (*types.Package, error) {
	if path == i.pkg.Path() {
		return i.pkg, nil
	}
	return nil, fmt.Errorf("only the verified target binding is in scope")
}

func analyze(q query) result {
	r := result{Definitions: []location{}, Calls: []location{}, Unparsed: []string{}}
	for _, input := range q.Targets {
		fset := token.NewFileSet()
		file, err := parser.ParseFile(fset, input.File, input.Text, parser.SkipObjectResolution)
		if err != nil || file.Name.Name != q.Package {
			r.Unparsed = append(r.Unparsed, input.File)
			continue
		}
		for _, decl := range file.Decls {
			if f, ok := decl.(*ast.FuncDecl); ok && f.Recv == nil && f.Name.Name == q.Symbol {
				r.Definitions = append(r.Definitions, location{input.File, fset.PositionFor(f.Name.Pos(), false).Line})
			}
		}
	}
	if len(r.Unparsed) > 0 {
		r.Status = "target-parse-incomplete"
		return r
	}
	if len(r.Definitions) != 1 {
		r.Status = "missing-or-ambiguous-function"
		return r
	}
	// Resolve the package qualifier lexically, including local shadowing.
	// The stub deliberately says nothing about the actual function signature.
	stub := types.NewPackage(q.ImportPath, q.Package)
	signature := types.NewSignatureType(nil, nil, nil, nil, nil, false)
	fn := types.NewFunc(token.NoPos, stub, q.Symbol, signature)
	stub.Scope().Insert(fn)
	stub.MarkComplete()
	for _, input := range q.Sources {
		fset := token.NewFileSet()
		file, err := parser.ParseFile(fset, input.File, input.Text, parser.SkipObjectResolution)
		if err != nil {
			r.Unparsed = append(r.Unparsed, input.File)
			continue
		}
		info := &types.Info{Uses: map[*ast.Ident]types.Object{}}
		config := types.Config{Importer: targetImporter{stub}, Error: func(error) {}}
		// Ignore semantic errors outside the verified binding; the target is
		// intentionally a stub and other module types are not resolved.
		config.Check("example.invalid/infra-lens-static-source", fset, []*ast.File{file}, info)
		ast.Inspect(file, func(n ast.Node) bool {
			call, ok := n.(*ast.CallExpr)
			if !ok {
				return true
			}
			sel, ok := call.Fun.(*ast.SelectorExpr)
			if !ok || sel.Sel.Name != q.Symbol || info.Uses[sel.Sel] != fn {
				return true
			}
			qualifier, ok := sel.X.(*ast.Ident)
			if ok {
				if pkg, ok := info.Uses[qualifier].(*types.PkgName); ok && pkg.Imported() == stub {
					r.Calls = append(r.Calls, location{input.File, fset.PositionFor(qualifier.Pos(), false).Line})
				}
			}
			return true
		})
	}
	r.Status = "no-direct-call-observed"
	if len(r.Calls) > 0 {
		r.Status = "observed"
	}
	if len(r.Unparsed) > 0 {
		r.Status = "source-parse-incomplete"
	}
	return r
}

func main() {
	var requests []query
	if err := json.NewDecoder(os.Stdin).Decode(&requests); err != nil {
		fmt.Fprintln(os.Stderr, "Invalid call evidence input")
		os.Exit(2)
	}
	results := make([]result, 0, len(requests))
	for _, request := range requests {
		results = append(results, analyze(request))
	}
	if err := json.NewEncoder(os.Stdout).Encode(results); err != nil {
		os.Exit(2)
	}
}
